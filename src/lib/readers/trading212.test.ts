import { describe, expect, test } from 'vitest'

import { parseCsv } from '../csv'
import { readTrading212 } from './trading212'

/* The shape of his Trading 212 history export (Dec 2026), made-up rows:
   no real amounts, names or ids. */
const HEAD =
  'Action,Time (UTC),ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),Total (Account CCY),Withholding tax,Currency (Withholding tax),Charge amount,Currency (Charge amount),Deposit fee,Currency (Deposit fee),Currency conversion fee,Currency (Currency conversion fee),Record Date'
const ROWS = [
  'Market buy,2026-01-08 10:10:32+00:00,US0000000001,AAA,Alpha Corp,,EOF1,2.0000000000,110.0000000000,USD,1.10000000,,,200.30,EUR,,,,,,,,0.30,EUR,',
  'Market buy,2026-01-13 14:10:32+00:00,DE0000000002,BBB,Beta AG,,EOF2,0.0100000000,2000.0000000000,EUR,1.00000000,,,20.00,EUR,,,,,,,,,,',
  'Limit buy,2026-03-06 20:21:25+00:00,US0000000003,CCC,Gamma Inc,,EOF3,0.5000000000,100.0000000000,USD,1.25000000,,,40.06,EUR,,,,,,,,0.06,EUR,',
  'Market sell,2026-04-16 12:51:25+00:00,US0000000001,AAA,Alpha Corp,,EOF4,1.0000000000,132.0000000000,USD,1.20000000,9.00,EUR,109.84,EUR,,,,,,,,0.16,EUR,',
  'Market buy,2026-07-31 11:34:09+00:00,IE0000000004,DDD,Delta ETF,,EOF5,4.0000000000,40.0000000000,GBP,0.80000000,,,200.30,EUR,,,,,,,,0.30,EUR,',
  'Dividend (Dividend),2026-02-18 10:34:55+00:00,DE0000000002,BBB,Beta AG,,,0.0100000000,1.000000,EUR,1.00000000,,,0.01,EUR,,0.00,EUR,,,,,,,',
  'Deposit,2026-03-25 22:09:35+00:00,,,,Transaction ID: X,,,,,,,,100.00,EUR,,,,101.00,EUR,-1.00,EUR,,,',
  'ADR Fee,2026-01-22 10:13:32+00:00,US0000000003,CCC,Gamma Inc,,,1.0,-0.02,USD,0.85,,,-0.02,USD,-0.02,,,,,,,,,2026-01-21',
  'Stock split close,2026-06-30 06:30:47+00:00,US0000000005,EEE,Epsilon Inc,,,10.0000000000,5.0000000000,USD,1.25000000,0.00,EUR,40.00,EUR,,,,,,,,,,',
  'Stock split open,2026-06-30 06:30:47+00:00,US0000000005,EEE,Epsilon Inc,,,40.0000000000,1.2500000000,USD,1.25000000,,,40.00,EUR,,,,,,,,,,',
  'Stock split close,2026-07-01 06:30:47+00:00,US0000000006,FFF,Phi Inc,,,300.0000000000,0.2000000000,USD,1.25000000,0.00,EUR,48.00,EUR,,,,,,,,,,',
  'Stock split open,2026-07-01 06:30:47+00:00,US0000000006,FFF,Phi Inc,,,1.0000000000,60.0000000000,USD,1.25000000,,,48.00,EUR,,,,,,,,,,',
]

const read = (text: string) => {
  const [header, ...rows] = parseCsv(text)
  const r = readTrading212(header, rows)
  if (r === null) throw new Error('not read as Trading 212')
  return r
}

describe('Trading 212 history CSV', () => {
  test('a stranger CSV is not read as Trading 212', () => {
    expect(readTrading212(['Date', 'Amount', 'Description'], [])).toBeNull()
  })

  test('buys and sells in euros: the price over the file’s own rate, its fee beside it', () => {
    const r = read([HEAD, ...ROWS].join('\n'))
    expect(r.kind).toBe('trades')
    expect(r.trades).toHaveLength(5)
    const [usd, eur, limit, sell, gbp] = r.trades
    expect(usd).toMatchObject({
      name: 'Alpha Corp',
      isin: 'US0000000001',
      side: 'buy',
      shares: 2,
      currency: 'EUR',
      fee: 0.3,
    })
    expect(usd.price).toBeCloseTo(100, 6)
    /* What the account paid: shares × price + fee is the file's Total. */
    expect(usd.shares * usd.price + (usd.fee ?? 0)).toBeCloseTo(200.3, 2)
    expect(eur).toMatchObject({ price: 2000, currency: 'EUR', shares: 0.01 })
    expect(eur.fee).toBeUndefined()
    expect(limit).toMatchObject({ side: 'buy', currency: 'EUR' })
    expect(limit.price).toBeCloseTo(80, 6)
    expect(sell).toMatchObject({ side: 'sell', shares: 1, currency: 'EUR' })
    expect(sell.price).toBeCloseTo(110, 6)
    expect(gbp.price).toBeCloseTo(50, 6)
    expect(gbp.currency).toBe('EUR')
  })

  /* 7 Dec: his reverse split left out made the company's file sum the
     old shares while the account held none. */
  test('a split is the change in shares: up, or down for a reverse split', () => {
    const r = read([HEAD, ...ROWS].join('\n'))
    expect(r.splits.map((s) => [s.name, s.shares])).toEqual([
      ['Epsilon Inc', 30],
      ['Phi Inc', -299],
    ])
    expect(r.skipped).not.toHaveProperty('stock split · reverse')
  })

  test('dividends, deposits and fees are left out, counted by their action', () => {
    const r = read([HEAD, ...ROWS].join('\n'))
    expect(r.skipped).toMatchObject({
      'dividend (dividend)': 1,
      deposit: 1,
      'adr fee': 1,
    })
    expect(r.transactions).toEqual([])
    expect(r.tickers).toBe(4)
  })

  test('an export with no Notes column reads the same', () => {
    const cut = (line: string) => {
      const cells = parseCsv(line)[0]
      cells.splice(5, 1)
      return cells.join(',')
    }
    const a = read([HEAD, ...ROWS].join('\n'))
    const b = read([cut(HEAD), ...ROWS.map(cut)].join('\n'))
    expect(b.trades).toEqual(a.trades)
    expect(b.splits).toEqual(a.splits)
  })

  test('the span is the first and last trade', () => {
    const r = read([HEAD, ...ROWS].join('\n'))
    expect(new Date(r.first ?? 0).toISOString().slice(0, 10)).toBe('2026-01-08')
    expect(new Date(r.last ?? 0).toISOString().slice(0, 10)).toBe('2026-07-31')
  })
})
