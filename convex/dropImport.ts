import { v } from 'convex/values'

import { internalMutation } from './_generated/server'
import { slotsOf, syncLedgers } from './ledgers'
import { unlinkSheets } from './vault'

/* A drop's trades taken back (6 Dec): his two Trading 212 files went in
   with pound and dollar prices saved as euros, and 687 trades beside the
   ones the account already had. Only the trades the given files wrote go
   — nothing else a file touches carries its id — and the files are left
   'done', so a drop of the same files is read again from scratch.
   Internal: run with the deploy key, never from the app. */
export const run = internalMutation({
  args: { intakeIds: v.array(v.id('intakes')) },
  returns: v.object({ removed: v.number() }),
  handler: async (ctx, args) => {
    let removed = 0
    for (const intakeId of args.intakeIds) {
      const intake = await ctx.db.get(intakeId)
      if (intake === null || intake.accountId === undefined) continue
      const accountId = intake.accountId
      const rows = await ctx.db
        .query('trades')
        .withIndex('by_owner_account', (q) =>
          q.eq('ownerId', intake.ownerId).eq('accountId', accountId),
        )
        .collect()
      const gone = rows.filter((t) => t.importId === intakeId)
      for (const t of gone) await ctx.db.delete(t._id)
      /* The positions read their ledger, not the trades (6 Dec: the 687
         were gone and his holdings still read double). */
      await syncLedgers(ctx, intake.ownerId, slotsOf(gone))
      removed += gone.length
    }
    return { removed }
  },
})

/* Rows a drop wrote twice (6 Dec: two Trade Republic top-ups saved again
   at what arrived, each with its Revolut side). Both sides of a pair are
   given, so neither keeps a link to a row that is gone. Internal. */
export const logs = internalMutation({
  args: { logIds: v.array(v.id('logs')) },
  returns: v.object({ removed: v.number() }),
  handler: async (ctx, args) => {
    let removed = 0
    for (const id of args.logIds) {
      const log = await ctx.db.get(id)
      if (log === null) continue
      await unlinkSheets(ctx, log.ownerId, log._id)
      await ctx.db.delete(log._id)
      removed++
    }
    return { removed }
  },
})

/* A row's other side taken off (6 Dec: Trade Republic's +500 top-up was
   given a Revolut side Revolut's balance never had). The row stays, with
   no account named as where it came from. Internal. */
export const unpair = internalMutation({
  args: { logId: v.id('logs') },
  returns: v.null(),
  handler: async (ctx, args) => {
    const log = await ctx.db.get(args.logId)
    if (log === null || log.meta === undefined) return null
    const { otherAccountId: _o, pairOf: _p, ...meta } = log.meta
    await ctx.db.patch(log._id, { meta })
    return null
  },
})
