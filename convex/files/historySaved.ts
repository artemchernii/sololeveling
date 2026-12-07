import type { Id } from '../_generated/dataModel'
import type { MutationCtx } from '../_generated/server'
import { alreadySaved } from '../../src/lib/savedTwins'

/* His Revolut history alone is thousands of trades. */
const HISTORY_TRADES = 8000

/**
 * A history's rows the account has saved already (7 Dec), counted once
 * when it is read or its account is picked, and kept on the intake — so
 * CHECK says "N to save · N already added", not every row of a re-drop
 * as new. The save itself still decides row by row (writeTrades).
 */
export async function countHistorySaved(
  ctx: MutationCtx,
  intakeId: Id<'intakes'>,
): Promise<void> {
  const intake = await ctx.db.get(intakeId)
  if (intake === null || intake.historyTrades === undefined) return
  const accountId = intake.accountId
  if (accountId === undefined) {
    await ctx.db.patch(intakeId, { historySaved: undefined })
    return
  }
  const rows = await ctx.db
    .query('intakeTrades')
    .withIndex('by_intake', (q) => q.eq('intakeId', intakeId))
    .take(HISTORY_TRADES)
  const saved = await ctx.db
    .query('trades')
    .withIndex('by_owner_account', (q) =>
      q.eq('ownerId', intake.ownerId).eq('accountId', accountId),
    )
    .take(HISTORY_TRADES)
  await ctx.db.patch(intakeId, {
    historySaved: alreadySaved(rows, saved),
  })
}
