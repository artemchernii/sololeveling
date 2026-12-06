import { close, mergeHistories } from '../../src/lib/sharesCheck'
import type { MutationCtx } from '../_generated/server'
import type { Doc, Id } from '../_generated/dataModel'
import { slotsOf, syncLedgers } from '../ledgers'
import { sharesFor } from '../sharesCheck'

/* The check after a trading history is saved (6 Dec, part B of
   docs/specs/2026-12-06-drop-source.md). His re-dropped Trading 212
   history matched the account file by file, then saved every company
   twice. Here a company the file matched is counted again from the
   trades now saved: if the app's shares are not the account's, the rows
   this drop wrote for it are taken back and both numbers are kept. */

const DAY = 86_400_000

export type Doubled = { name: string; after: number; account: number }

/** Shares from saved trades: buys, splits and gifts in, sells out. */
export const sharesOfTrades = (
  trades: ReadonlyArray<Pick<Doc<'trades'>, 'side' | 'shares'>>,
): number =>
  Math.round(
    trades.reduce((t, x) => t + (x.side === 'sell' ? -x.shares : x.shares), 0) *
      1e6,
  ) / 1e6

export async function takeBackDoubles(
  ctx: MutationCtx,
  ownerId: string,
  accountId: Id<'accounts'>,
  histories: ReadonlyArray<Doc<'intakes'>>,
): Promise<{
  doubled: Array<Doubled>
  removed: number
  symbols: Array<string>
}> {
  const none = { doubled: [], removed: 0, symbols: [] }
  const files = histories.filter((i) => i.historyShares !== undefined)
  if (files.length === 0) return none
  const file = {
    ...files[0],
    historyShares: mergeHistories(
      files.flatMap((i) => (i.historyShares ? [i.historyShares] : [])),
    ),
    historyFound: files.flatMap((i) => i.historyFound ?? []),
  }
  const check = await sharesFor(ctx, ownerId, file, accountId)
  if (check === null || check.state !== 'checked' || check.lookAt === null)
    return none
  const lookAt = check.lookAt
  const ids = new Set<Id<'intakes'>>(files.map((i) => i._id))
  const mine = (
    await ctx.db
      .query('trades')
      .withIndex('by_owner_account', (q) =>
        q.eq('ownerId', ownerId).eq('accountId', accountId),
      )
      .collect()
  ).filter((t) => t.importId !== undefined && ids.has(t.importId))
  const byInstrument = new Map<Id<'instruments'>, Array<Doc<'trades'>>>()
  for (const t of mine)
    byInstrument.set(t.instrumentId, [
      ...(byInstrument.get(t.instrumentId) ?? []),
      t,
    ])
  const doubled: Array<Doubled> = []
  const gone: Array<Doc<'trades'>> = []
  const symbols: Array<string> = []
  for (const [instrumentId, rows] of byInstrument) {
    const inst = await ctx.db.get(instrumentId)
    const line = check.lines.find((l) => l.same && l.symbol === inst?.symbol)
    if (!inst || !line) continue
    const saved = await ctx.db
      .query('trades')
      .withIndex('by_owner_account_instrument_time', (q) =>
        q
          .eq('ownerId', ownerId)
          .eq('accountId', accountId)
          .eq('instrumentId', instrumentId)
          .lte('occurredAt', lookAt + DAY),
      )
      .collect()
    const after = sharesOfTrades(saved)
    if (close(after, line.account, false)) continue
    for (const t of rows) await ctx.db.delete(t._id)
    gone.push(...rows)
    symbols.push(inst.symbol)
    doubled.push({ name: line.name, after, account: line.account })
  }
  if (gone.length > 0) await syncLedgers(ctx, ownerId, slotsOf(gone))
  return { doubled, removed: gone.length, symbols }
}
