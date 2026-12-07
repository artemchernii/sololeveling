import { v } from 'convex/values'

import { sumCheckValue } from '../rowBalance'
import { sharesValue } from '../sharesCheck'
import { totalValue } from '../holdingsTotal'
import { transferValue } from '../transferMatch'
import type { Doc } from '../_generated/dataModel'
import { tickerBase } from '../../src/lib/market'
import { completePosition, sameCompany } from '../../src/lib/intake'

/* The shapes a batch review returns, and the small helpers gatherBatch
   (batch.ts) reads a drop with. Split from batch.ts on 21 Nov, when it
   passed 890 lines. */

const monthState = v.union(
  v.literal('none'),
  v.literal('had'),
  v.literal('add'),
  v.literal('hole'),
)

export const reading = v.object({ asOf: v.number(), value: v.number() })

export const batchAsk = v.union(
  /* Read, but nothing on it says whose — a screenshot, mostly. */
  v.object({
    kind: v.literal('whose'),
    intakeId: v.id('intakes'),
    name: v.string(),
    image: v.boolean(),
    /* What it found, so he can tell which it is. */
    what: v.union(
      v.literal('transactions'),
      v.literal('holdings'),
      v.literal('trades'),
    ),
    rows: v.number(),
    from: v.union(v.number(), v.null()),
    to: v.union(v.number(), v.null()),
    investedEur: v.union(v.number(), v.null()),
    cashEur: v.union(v.number(), v.null()),
    seen: v.union(v.string(), v.null()),
  }),
  v.object({
    kind: v.literal('hole'),
    accountId: v.id('accounts'),
    month: v.string(),
  }),
  v.object({
    kind: v.literal('oneSide'),
    intakeId: v.id('intakes'),
    index: v.number(),
    accountId: v.id('accounts'),
    amount: v.number(),
    occurredAt: v.number(),
    merchant: v.string(),
    /* The account it trades money with most — offered first. */
    likely: v.union(v.id('accounts'), v.null()),
  }),
  v.object({
    kind: v.literal('gap'),
    key: v.string(),
    accountId: v.id('accounts'),
    from: v.number(),
    to: v.number(),
    gap: v.number(),
  }),
  /* A broker screen with positions the app cannot complete on its own —
     checked on the screen that can. */
  v.object({
    kind: v.literal('holdings'),
    intakeId: v.id('intakes'),
    name: v.string(),
    accountId: v.id('accounts'),
    missing: v.number(),
    positions: v.number(),
  }),
  v.object({
    kind: v.literal('failed'),
    intakeId: v.id('intakes'),
    name: v.string(),
    image: v.boolean(),
    error: v.string(),
    retryable: v.boolean(),
  }),
)

export const batchAccount = v.object({
  /* His account — or null for a bank the app knows that he has not added:
     the block shows what the files say, and one tap keeps it. */
  accountId: v.union(v.id('accounts'), v.null()),
  product: v.union(
    v.object({
      id: v.string(),
      name: v.string(),
      accountTail: v.union(v.string(), v.null()),
      holder: v.union(v.string(), v.null()),
    }),
    v.null(),
  ),
  leftOut: v.boolean(),
  files: v.array(
    v.object({
      intakeId: v.id('intakes'),
      name: v.string(),
      kind: v.union(
        v.literal('transactions'),
        v.literal('holdings'),
        v.literal('trades'),
      ),
      image: v.boolean(),
      /* Rows the bank itself sent: no file was read. */
      bank: v.boolean(),
    }),
  ),
  fresh: v.number(),
  had: v.number(),
  /* The file prints a balance the account does not hold yet. */
  balanceNews: v.boolean(),
  /* Does it add up (11 Oct): null when the account holds no balance. */
  check: v.union(sumCheckValue, v.null()),
  /* Rows that are one side of a transfer between two of his accounts
     (12 Oct, convex/transferMatch.ts). */
  transfers: v.array(transferValue),
  /* It does not, and he has not said what to do: apply leaves it. */
  held: v.boolean(),
  trades: v.number(),
  /* Of those, already saved in the account (a history dropped again). */
  tradesSaved: v.number(),
  /* A trading history against the account's shares (11 Oct). */
  shares: v.union(sharesValue, v.null()),
  holdings: v.union(
    v.object({
      positions: v.number(),
      investedEur: v.number(),
      cashEur: v.union(v.number(), v.null()),
      totalEur: v.union(v.number(), v.null()),
      complete: v.boolean(),
      /* The positions and the cash against the printed total (11 Oct). */
      total: totalValue,
    }),
    v.null(),
  ),
  first: v.union(reading, v.null()),
  last: v.union(reading, v.null()),
  months: v.array(monthState),
  gaps: v.number(),
  /* Pending rows that explain the last balance (an app's "Pending −1,205"
     already taken off what it shows). */
  pending: v.number(),
  rows: v.array(
    v.object({
      occurredAt: v.number(),
      merchant: v.string(),
      amount: v.number(),
      kind: v.union(v.literal('spend'), v.literal('income'), v.literal('move')),
      category: v.union(v.string(), v.null()),
      had: v.boolean(),
      pending: v.boolean(),
    }),
  ),
})

/** Signed as the account sees it: money out is negative. */
export function signedLog(l: Doc<'logs'>): number {
  const value = l.value ?? 0
  return l.kind === 'expense' ? -value : value
}

export const isImage = (i: Doc<'intakes'>) =>
  (i.files ?? []).some((f) => f.contentType.startsWith('image/'))

/* What a broker's screens in one drop show together: Trading 212 puts
   the positions on one screen and the cash on another (3 Oct). */
export function mergedHoldings(
  list: ReadonlyArray<Doc<'intakes'>>,
  /* What the account holds already: a row read with no listing, or with
     another listing of the same fund, is the held one (7 Dec: a delisted
     share, and a fund read under another exchange's ticker). */
  held: ReadonlyArray<Held> = [],
) {
  const screens = list.filter((i) => i.kind === 'holdings')
  if (screens.length === 0) return null
  /* Two scrolls of one list overlap (3 Oct: IMG_9239 and IMG_9250 both
     show the six ETFs): one position per fund, the later reading's. */
  const byFund = new Map<
    string,
    NonNullable<Doc<'intakes'>['positions']>[number]
  >()
  for (const i of [...screens].sort(
    (a, b) => (a.readAt ?? a._creationTime) - (b.readAt ?? b._creationTime),
  ))
    for (const p of i.positions ?? []) {
      const c =
        p.preferred !== undefined && p.preferred >= 0
          ? p.candidates[p.preferred]
          : undefined
      byFund.set(c ? tickerBase(c.symbol) : `name:${p.name}`, p)
    }
  const positions = [...byFund.values()]
  const rows = positions.map((p) => {
    const c = completePosition(p, p.todayPriceEur)
    /* -1: no listing's price fits what the screen printed — asked, not
       filed under the first search hit. */
    const read =
      p.preferred === undefined
        ? p.candidates.at(0)
        : p.preferred >= 0
          ? p.candidates[p.preferred]
          : undefined
    const mine = heldAs(p, read, held)
    const pick = mine ?? read
    const paid =
      p.valueEur !== undefined &&
      p.changePct !== undefined &&
      p.changePct > -100
        ? Math.round((p.valueEur / (1 + p.changePct / 100)) * 100) / 100
        : undefined
    return pick !== undefined && c.shares !== undefined && c.shares > 0
      ? {
          candidate: pick,
          isin: p.isin,
          shares: c.shares,
          paidEur: paid,
          sharesCalculated: c.sharesCalculated || undefined,
        }
      : null
  })
  const cash = screens.find((i) => i.cashEur !== undefined)?.cashEur
  /* One screen's total may be the positions alone (212's list: €2,014),
     another the whole account (its summary: €15,008): the account's is
     the larger. */
  const totals = screens.flatMap((i) =>
    i.totalEur === undefined ? [] : [i.totalEur],
  )
  /* A statement in two currencies prints a total for each part
     (Revolut's USD page and EUR page, 7 Dec): neither is the account's. */
  const parts = screens.some(
    (i) => new Set((i.cashLines ?? []).map((l) => l.currency)).size > 1,
  )
  const total = totals.length && !parts ? Math.max(...totals) : undefined
  /* Worth now: as printed, else its shares at today's fetched price
     (a dollar row has no euro value printed). */
  const worth = (p: (typeof positions)[number]) =>
    p.valueEur ??
    (p.shares !== undefined && p.todayPriceEur !== undefined
      ? p.shares * p.todayPriceEur
      : 0)
  return {
    screens,
    rows,
    cashEur: cash ?? null,
    totalEur: total ?? null,
    /* Each position's worth, for the check against the total: a dollar
       row's from today's price (no total is checked for those files). */
    values: positions.map((p) => {
      const w = worth(p)
      return p.valueEur ?? (w > 0 ? Math.round(w * 100) / 100 : undefined)
    }),
    /* Under the ticker it is saved as: the held one when it matched. */
    lines: positions.map((p, i) => {
      const c = rows[i]?.candidate ?? p.candidates.at(p.preferred ?? 0)
      const w = worth(p)
      return {
        name: p.name,
        symbol: c?.symbol ?? null,
        type: c?.type ?? null,
        valueEur: p.valueEur ?? (w > 0 ? Math.round(w * 100) / 100 : null),
      }
    }),
    investedEur:
      Math.round(positions.reduce((t, p) => t + worth(p), 0) * 100) / 100,
    missing: rows.filter((r) => r === null).length,
  }
}

type Held = {
  symbol: string
  name: string
  exchange: string
  type: string
  isin?: string
}

/* The held listing a read row is: same ticker, else same ISIN or company
   name — never a guess between two. */
function heldAs(
  p: { name: string; isin?: string },
  read: { symbol: string } | undefined,
  held: ReadonlyArray<Held>,
) {
  if (held.length === 0) return undefined
  if (
    read &&
    held.some((h) => tickerBase(h.symbol) === tickerBase(read.symbol))
  )
    return undefined
  const k = sameCompany({ name: p.name, isin: p.isin }, held)
  if (k < 0) return undefined
  const h = held[k]
  return { symbol: h.symbol, name: h.name, exchange: h.exchange, type: h.type }
}
