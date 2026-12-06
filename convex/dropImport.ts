import { v } from 'convex/values'

import { internalMutation } from './_generated/server'
import { slotsOf, syncLedgers } from './ledgers'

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
