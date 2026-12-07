import { parseDay, parseMoney } from '../csv'
import { applyLayout } from '../csvLayout'
import type { CsvLayout, CsvReading } from '../csvLayout'
import type { ReadTrade } from '../intake'

/* Revolut's three CSVs, read in code with no model (spec
   docs/specs/2026-12-06-drop-source.md, slice 2). The account and the
   trading file are read by applyLayout on a fixed column map — the map
   the model drew for them, so a re-drop reads the rows already saved the
   same way — with the states it left out put back: a REVERTED payment
   never happened, a PENDING one is not final yet. */

export const REVOLUT_INSTITUTION = 'Revolut'

/** Each named column's place, or null when one is missing. */
function columns<TKey extends string>(
  header: ReadonlyArray<string>,
  want: Record<TKey, string>,
): Record<TKey, number> | null {
  const names = header.map((h) => h.trim().toLowerCase())
  const out = {} as Record<TKey, number>
  for (const [k, name] of Object.entries(want) as Array<[TKey, string]>) {
    const i = names.indexOf(name)
    if (i < 0) return null
    out[k] = i
  }
  return out
}

const NO_TRADES = {
  buyPrefixes: [],
  sellPrefixes: [],
  splitPrefixes: [],
}

/** "Type,Product,Started Date,Completed Date,Description,Amount,Fee,…" */
export function readRevolutAccount(
  header: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): CsvReading | null {
  const c = columns(header, {
    date: 'started date',
    description: 'description',
    amount: 'amount',
    fee: 'fee',
    currency: 'currency',
    state: 'state',
    balance: 'balance',
  })
  if (c === null) return null
  const layout: CsvLayout = {
    kind: 'transactions',
    institution: REVOLUT_INSTITUTION,
    currency: 'EUR',
    dateColumn: c.date,
    dateOrder: 'ymd',
    decimal: '.',
    descriptionColumn: c.description,
    amountColumn: c.amount,
    feeColumn: c.fee,
    currencyColumn: c.currency,
    stateColumn: c.state,
    balanceColumn: c.balance,
    pendingValues: ['PENDING'],
    skipValues: ['REVERTED', 'DECLINED', 'FAILED'],
    ...NO_TRADES,
  }
  return applyLayout(rows, layout)
}

/** "Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate" */
export function readRevolutTrading(
  header: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): CsvReading | null {
  const c = columns(header, {
    date: 'date',
    ticker: 'ticker',
    type: 'type',
    quantity: 'quantity',
    price: 'price per share',
    currency: 'currency',
  })
  if (c === null) return null
  return applyLayout(rows, {
    kind: 'trades',
    institution: REVOLUT_INSTITUTION,
    dateColumn: c.date,
    dateOrder: 'ymd',
    decimal: '.',
    tickerColumn: c.ticker,
    typeColumn: c.type,
    quantityColumn: c.quantity,
    priceColumn: c.price,
    currencyColumn: c.currency,
    /* "BUY - MARKET", "SELL - LIMIT"; a transfer between Revolut's own
       companies moves no shares of his. */
    buyPrefixes: ['BUY'],
    sellPrefixes: ['SELL'],
    splitPrefixes: ['STOCK SPLIT'],
    pendingValues: [],
    skipValues: [],
  })
}

/* Revolut's crypto export: coins, priced as SYM-EUR, read as its PDF
   statement is — the fee taken in coins, a staking reward given at 0. */
/** "Symbol,Type,Quantity,Price,Value,Fees,Date" */
export function readRevolutCrypto(
  header: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): CsvReading | null {
  const c = columns(header, {
    symbol: 'symbol',
    type: 'type',
    quantity: 'quantity',
    price: 'price',
    fees: 'fees',
    date: 'date',
  })
  if (c === null) return null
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
  const coins = new Set<string>()
  for (const r of rows) {
    if (r.every((x) => x.trim() === '')) continue
    const cell = (i: number) => (r[i] ?? '').trim()
    const occurredAt = parseDay(cell(c.date), 'mdy')
    if (occurredAt === undefined) {
      skip('no date')
      continue
    }
    const type = cell(c.type).toLowerCase()
    const side =
      type === 'buy'
        ? 'buy'
        : type === 'sell'
          ? 'sell'
          : type.startsWith('staking reward')
            ? 'reward'
            : null
    const name = cell(c.symbol).toUpperCase()
    const shares = Math.abs(parseMoney(cell(c.quantity))?.value ?? 0)
    if (side === null) {
      skip(type || 'no type')
      continue
    }
    const price = parseMoney(cell(c.price))
    const fee = parseMoney(cell(c.fees))
    if (
      !name ||
      !(shares > 0) ||
      (side !== 'reward' && !(price && price.value > 0))
    ) {
      skip('unreadable')
      continue
    }
    const trade: ReadTrade = {
      occurredAt,
      name,
      side,
      shares,
      price: side === 'reward' ? 0 : (price?.value ?? 0),
      currency: (side === 'reward' ? 'EUR' : (price?.currency ?? 'EUR')).slice(
        0,
        3,
      ),
      ...(side !== 'reward' && fee && fee.value > 0 ? { fee: fee.value } : {}),
      crypto: true,
    }
    out.trades.push(trade)
    coins.add(name)
    out.first = Math.min(out.first ?? Infinity, occurredAt)
    out.last = Math.max(out.last ?? -Infinity, occurredAt)
  }
  out.tickers = coins.size
  return out
}
