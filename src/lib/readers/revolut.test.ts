import { describe, expect, test } from 'vitest'

import { parseCsv } from '../csv'
import {
  readRevolutAccount,
  readRevolutCrypto,
  readRevolutTrading,
} from './revolut'

/* The shapes of his Revolut exports, made-up rows: no real amounts,
   names or ids. */
const ACCOUNT = `Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance
Card Payment,Current,2026-10-01 09:15:00,2026-10-02 10:00:00,Coffee Shop,-3.50,0.00,EUR,COMPLETED,96.50
Topup,Current,2026-10-02 12:00:00,2026-10-02 12:00:01,Top-up by *1234,50.00,0.00,EUR,COMPLETED,146.50
Card Payment,Current,2026-10-03 18:00:00,,Bookshop,-12.00,0.00,EUR,PENDING,
Card Payment,Current,2026-10-04 18:00:00,2026-10-04 18:00:00,Refunded Shop,-9.00,0.00,EUR,REVERTED,
Exchange,Current,2026-10-05 14:05:14,2026-10-05 14:05:14,Exchanged to XAU,0.010000,0.000050,XAU,COMPLETED,0.009950
`

const TRADING = `Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate
2026-06-08T17:44:05.588105Z,AAA,BUY - MARKET,1.5,USD 20.00,USD 30,USD,1.1000
2026-06-09T07:13:50.935201Z,,CASH TOP-UP,,,USD 14,USD,1.1000
2026-06-11T18:47:08.088Z,AAA,SELL - MARKET,0.5,USD 22.00,USD 11,USD,1.1000
2026-06-30T05:42:46.480494Z,AAA,DIVIDEND,,,USD 0.10,USD,1.1000
2026-08-31T08:18:01.895925Z,AAA,STOCK SPLIT,3,,USD 0,USD,1.1000
2026-09-06T08:28:57.950506Z,BBB,TRANSFER FROM REVOLUT TRADING LTD TO REVOLUT SECURITIES EUROPE UAB,0.2,,USD 0,USD,1.1000
2026-09-21T15:08:55.489Z,CCC,BUY - MARKET,10,EUR 3.10,EUR 31,EUR,1.0000
`

const CRYPTO = `Symbol,Type,Quantity,Price,Value,Fees,Date
ETH,Buy,0.05,"€2,000.00",€100.00,€1.49,"Nov 6, 2026, 7:47:33 PM"
SOL,Sell,2,€50.00,€100.00,€1.49,"Dec 5, 2026, 5:43:52 PM"
SOL,Staking reward,0.000084,,,,"Nov 2, 2026, 6:44:16 AM"
`

const rows = (text: string) => {
  const [header, ...body] = parseCsv(text)
  return [header, body] as const
}

describe('Revolut account CSV', () => {
  const r = readRevolutAccount(...rows(ACCOUNT))
  test('a stranger CSV is not read as Revolut', () => {
    expect(readRevolutAccount(['Date', 'Amount'], [])).toBeNull()
  })
  test('money rows by the started day; reverted left out; pending said', () => {
    expect(r?.kind).toBe('transactions')
    expect(
      r?.transactions.map((t) => [t.merchant, t.amount, t.pending]),
    ).toEqual([
      ['Coffee Shop', -3.5, false],
      ['Top-up by *1234', 50, false],
      ['Bookshop', -12, true],
      ['Exchanged to XAU', 0.01, false],
    ])
    expect(r?.skipped).toEqual({ REVERTED: 1 })
  })
  test('the balance of each money as printed, a metal to every decimal', () => {
    expect(r?.closings.EUR.value).toBe(146.5)
    expect(r?.closings.XAU.value).toBe(0.00995)
  })
})

describe('Revolut trading CSV', () => {
  const r = readRevolutTrading(...rows(TRADING))
  test('a stranger CSV is not read as Revolut trading', () => {
    expect(readRevolutTrading(['Date', 'Amount'], [])).toBeNull()
  })
  test('buys and sells at the printed price and its money', () => {
    expect(r?.kind).toBe('trades')
    expect(
      r?.trades.map((t) => [t.name, t.side, t.shares, t.price, t.currency]),
    ).toEqual([
      ['AAA', 'buy', 1.5, 20, 'USD'],
      ['AAA', 'sell', 0.5, 22, 'USD'],
      ['CCC', 'buy', 10, 3.1, 'EUR'],
    ])
  })
  test('a split adds its shares; cash, dividends and transfers are left out', () => {
    expect(r?.splits.map((s) => [s.name, s.shares])).toEqual([['AAA', 3]])
    expect(r?.skipped).toMatchObject({
      'CASH TOP-UP': 1,
      DIVIDEND: 1,
      'TRANSFER FROM REVOLUT TRADING LTD TO REVOLUT SECURITIES EUROPE UAB': 1,
    })
  })
})

describe('Revolut crypto CSV', () => {
  const r = readRevolutCrypto(...rows(CRYPTO))
  test('a stranger CSV is not read as Revolut crypto', () => {
    expect(readRevolutCrypto(['Date', 'Amount'], [])).toBeNull()
  })
  test('coins: buys and sells with their fee, staking rewards given at 0', () => {
    expect(r?.trades).toMatchObject([
      {
        name: 'ETH',
        side: 'buy',
        shares: 0.05,
        price: 2000,
        fee: 1.49,
        currency: 'EUR',
        crypto: true,
      },
      {
        name: 'SOL',
        side: 'sell',
        shares: 2,
        price: 50,
        fee: 1.49,
        crypto: true,
      },
      { name: 'SOL', side: 'reward', shares: 0.000084, price: 0, crypto: true },
    ])
    expect(r?.tickers).toBe(2)
  })
  test('days written with the month’s name', () => {
    const d = new Date(r?.trades[0].occurredAt ?? 0)
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate()]).toEqual([
      2026, 11, 6,
    ])
  })
})
