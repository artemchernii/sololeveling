import { parseDay } from '../csv'
import type { CsvReading } from '../csvLayout'
import type { ReadTrade } from '../intake'

/* Trading 212's history export, read in code with no model (spec
   docs/specs/2026-12-06-drop-source.md, slice 2). The model's column
   map missed the price's currency on 6 Dec and every dollar price went
   in as euros; here every column is named.

   A price is in the company's money (USD, GBP, EUR); the file's own
   "Exchange rate" turns it into the account's (price ÷ rate), so a buy
   is saved for what the account paid — shares × price + its conversion
   fee is the file's Total. A split is the change in shares, fewer
   after a reverse split. Some exports have no Notes column, some a
   "Total (Account CCY)": columns are found by name. */

export const T212_INSTITUTION = 'Trading 212'

const NEED = [
  'action',
  'time (utc)',
  'ticker',
  'name',
  'no. of shares',
  'price / share',
] as const

const num = (s: string | undefined) => {
  const t = (s ?? '').trim()
  if (t === '') return undefined
  const n = Number(t)
  return Number.isFinite(n) ? n : undefined
}
const round = (n: number, places: number) => {
  const f = 10 ** places
  return Math.round(n * f) / f
}

export function readTrading212(
  header: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): CsvReading | null {
  const names = header.map((h) => h.trim().toLowerCase())
  if (NEED.some((n) => !names.includes(n))) return null
  const at = (n: string) => names.indexOf(n)
  const out: CsvReading = {
    kind: 'trades',
    transactions: [],
    trades: [],
    splits: [],
    skipped: {},
    closings: {},
    tickers: 0,
  }
  const skip = (why: string) => (out.skipped[why] = (out.skipped[why] ?? 0) + 1)
  const tickers = new Set<string>()
  /* A split is two rows at one time: the old shares closed, the new
     ones opened. */
  const splits = new Map<
    string,
    { occurredAt: number; name: string; close?: number; open?: number }
  >()

  for (const r of rows) {
    if (r.every((x) => x.trim() === '')) continue
    const cell = (n: string) => {
      const i = at(n)
      return i < 0 ? '' : (r[i] ?? '').trim()
    }
    const action = cell('action').toLowerCase()
    const occurredAt = parseDay(cell('time (utc)'), 'ymd')
    if (occurredAt === undefined) {
      skip('no date')
      continue
    }
    const ticker = cell('ticker')
    const name = (cell('name') || ticker).slice(0, 120)
    const shares = num(cell('no. of shares'))

    if (action === 'stock split open' || action === 'stock split close') {
      const key = `${ticker}|${cell('time (utc)')}`
      const s = splits.get(key) ?? { occurredAt, name }
      if (action === 'stock split open') s.open = shares
      else s.close = shares
      splits.set(key, s)
      continue
    }
    const side = /\bbuy$/.test(action)
      ? 'buy'
      : /\bsell$/.test(action)
        ? 'sell'
        : null
    if (side === null) {
      skip(action || 'no type')
      continue
    }
    const price = num(cell('price / share'))
    if (
      !name ||
      !(shares !== undefined && shares > 0) ||
      !(price !== undefined && price > 0)
    ) {
      skip('unreadable')
      continue
    }
    const priceCcy = cell('currency (price / share)').toUpperCase()
    const totalCcy = cell('currency (total)').toUpperCase()
    const rate = num(cell('exchange rate'))
    const inAccount =
      totalCcy !== '' && rate !== undefined && rate > 0 && priceCcy !== totalCcy
    const currency = (
      inAccount ? totalCcy : priceCcy || totalCcy || 'EUR'
    ).slice(0, 3)
    /* The fees the account paid, in the trade's money. */
    let fee = 0
    for (const f of ['currency conversion fee', 'french transaction tax']) {
      const v = num(cell(f))
      const c = cell(`currency (${f})`).toUpperCase()
      if (v !== undefined && (c === '' || c === currency)) fee += Math.abs(v)
    }
    const isin = cell('isin').toUpperCase()
    const trade: ReadTrade = {
      occurredAt,
      name,
      isin: /^[A-Z]{2}[A-Z0-9]{10}$/.test(isin) ? isin : undefined,
      side,
      shares,
      price: round(inAccount ? price / rate : price, 6),
      currency,
      ...(fee > 0 ? { fee: round(fee, 2) } : {}),
    }
    out.trades.push(trade)
    tickers.add(ticker || name)
    out.first = Math.min(out.first ?? Infinity, occurredAt)
    out.last = Math.max(out.last ?? -Infinity, occurredAt)
  }

  for (const s of splits.values()) {
    if (s.open === undefined || s.close === undefined) {
      skip('stock split')
      continue
    }
    /* The change in shares: fewer after a reverse split (7 Dec: his
       −3x short, left out, made the file sum the old shares). */
    const added = round(s.open - s.close, 8)
    if (added === 0) continue
    out.splits.push({ occurredAt: s.occurredAt, name: s.name, shares: added })
  }
  out.tickers = tickers.size
  return out
}
