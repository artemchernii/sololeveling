import { hasBrokerCash } from './accounts'
import { brokerOrder } from '../src/lib/brokerOrder'
import { costPrice } from '../src/lib/tradeCost'
import type { QueryCtx } from './_generated/server'
import type { Doc, Id } from './_generated/dataModel'

/* A statement's own orders, for the sum check in rowBalance.ts. Split
   from it on 21 Nov, when it passed 500 lines. */

const DAY = 86_400_000
const cents = (n: number) => Math.round(n * 100)

/** A file's own buys and sells as money rows (12 Nov: Trade Republic's
    statement ended at €399.72 after a €101.09 buy of that day, the buy
    among the file's orders — the check summed the money rows only and
    asked about "NO ROW · €101.09 OUT"). Only where shares are paid from
    these euros, only orders in the balance's currency dated after `from`,
    and not one the account already has: that one is in `was`
    (tradedSince). */
export async function tradeRows(
  ctx: QueryCtx,
  ownerId: string,
  account: Doc<'accounts'>,
  orders: ReadonlyArray<FileTrade>,
  currency: string,
  from: number,
): Promise<Array<{ at: number; cents: number; name: string }>> {
  if (
    currency !== 'EUR' ||
    !account.kinds.includes('broker') ||
    hasBrokerCash(account)
  )
    return []
  const mine = orders.filter(
    (t) =>
      (t.side === 'buy' || t.side === 'sell') &&
      !t.crypto &&
      t.currency === currency &&
      t.occurredAt > from,
  )
  if (mine.length === 0) return []
  const stored = await ctx.db
    .query('trades')
    .withIndex('by_owner_account_time', (q) =>
      q
        .eq('ownerId', ownerId)
        .eq('accountId', account._id)
        .gt('occurredAt', from - 2 * DAY),
    )
    .take(200)
  const claimed = new Set<string>()
  const paid = await orderLogs(ctx, ownerId, account._id, from)
  return mine.flatMap((t) => {
    const twin = stored.find(
      (x) =>
        !claimed.has(x._id) &&
        x.side === t.side &&
        Math.abs(x.shares - t.shares) < 1e-6 &&
        Math.abs(x.occurredAt - t.occurredAt) <= 2 * DAY + 3_600_000,
    )
    if (twin) {
      claimed.add(twin._id)
      return []
    }
    const worth = cents(t.shares * costPrice(t))
    if (orderCash(paid, claimed, t.occurredAt, worth / 100)) return []
    return [
      {
        at: t.occurredAt,
        cents: t.side === 'buy' ? -worth : worth,
        name: t.name,
      },
    ]
  })
}

export type FileTrade = NonNullable<Doc<'intakes'>['trades']>[number]

/** A broker's cash list already saved an order's money (6 Dec: Trade
    Republic's "Nebius Group (A) 4 Dec • Sell Order", €163.71, kept as
    money in; the statement then brought the same sale as a trade, and the
    check counted €163.71 twice). Those rows, for `orderCash`. */
export async function orderLogs(
  ctx: QueryCtx,
  ownerId: string,
  accountId: Id<'accounts'>,
  from: number,
): Promise<Array<Doc<'logs'>>> {
  const rows = await ctx.db
    .query('logs')
    .withIndex('by_owner_account_time', (q) =>
      q
        .eq('ownerId', ownerId)
        .eq('accountId', accountId)
        .gt('occurredAt', from - 3 * DAY),
    )
    .take(500)
  return rows.filter(
    (l) => l.kind === 'move' && brokerOrder(l.meta?.raw ?? l.text ?? ''),
  )
}

/** The saved row that is this order's money: within two days, the same
    euros to a cent or 1% (a fee may sit in one of them). Claimed once. */
export function orderCash(
  logs: ReadonlyArray<Doc<'logs'>>,
  claimed: Set<string>,
  at: number,
  euros: number,
): Doc<'logs'> | undefined {
  const hit = logs.find(
    (l) =>
      !claimed.has(l._id) &&
      Math.abs(l.occurredAt - at) <= 2 * DAY + 3_600_000 &&
      Math.abs((l.value ?? 0) - euros) <= Math.max(0.01, euros * 0.01),
  )
  if (hit) claimed.add(hit._id)
  return hit
}
