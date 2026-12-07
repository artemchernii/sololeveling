import { v } from 'convex/values'
import { internalMutation } from './_generated/server'

/* One-off (7 Dec): a coin buy saved twice by two files before the 6 Dec
   twin rule, and a stale look beside a traded share. Run once on dev with
   the deploy key, then removed. */
export const dropRows = internalMutation({
  args: {
    trades: v.array(v.id('trades')),
    holdings: v.array(v.id('holdings')),
  },
  returns: v.object({ trades: v.number(), holdings: v.number() }),
  handler: async (ctx, args) => {
    let trades = 0
    let holdings = 0
    for (const id of args.trades)
      if ((await ctx.db.get(id)) !== null) {
        await ctx.db.delete(id)
        trades++
      }
    for (const id of args.holdings)
      if ((await ctx.db.get(id)) !== null) {
        await ctx.db.delete(id)
        holdings++
      }
    return { trades, holdings }
  },
})
