import { describe, expect, it } from 'vitest'
import { mergedHoldings } from './batchShape'
import type { Doc } from '../_generated/dataModel'

/* A broker statement in Revolut's shape: a USD part and a EUR
   part, one row with no listing, one fund read under another listing. */
const statement = {
  _id: 'i1',
  _creationTime: 1,
  readAt: 2,
  kind: 'holdings',
  totalEur: 1200.5,
  cashEur: 400.25,
  cashLines: [
    { amount: 900, currency: 'USD' },
    { amount: 400.25, currency: 'EUR' },
  ],
  positions: [
    {
      name: 'Mastercard',
      isin: 'US57636Q1040',
      shares: 2.5,
      todayPriceEur: 100,
      preferred: 0,
      candidates: [
        { symbol: 'MA', name: 'Mastercard', exchange: 'NYSE', type: 'EQUITY' },
      ],
    },
    { name: 'Ozon', isin: 'US69269L1044', shares: 3, candidates: [] },
    {
      name: 'Vanguard FTSE All-World High Div ETF (Acc)',
      isin: 'IE00BK5BR626',
      shares: 4,
      valueEur: 200,
      todayPriceEur: 50,
      preferred: 0,
      candidates: [
        { symbol: 'VHYA.L', name: 'Vanguard', exchange: 'London', type: 'ETF' },
      ],
    },
  ],
} as unknown as Doc<'intakes'>

const held = [
  {
    symbol: 'OZON',
    name: 'Ozon Holdings',
    exchange: 'NASDAQ',
    type: 'EQUITY',
    isin: 'US69269L1044',
  },
  {
    symbol: 'VGWE.DE',
    name: 'Vanguard FTSE All-World High Dividend Yield',
    exchange: 'XETRA',
    type: 'ETF',
    isin: 'IE00BK5BR626',
  },
]

describe('mergedHoldings · a statement in two currencies', () => {
  it('a row with no listing is the held one of its ISIN', () => {
    const m = mergedHoldings([statement], held)!
    expect(m.missing).toBe(0)
    expect(m.rows[1]?.candidate.symbol).toBe('OZON')
  })

  it('another listing of a held fund is the held one', () => {
    const m = mergedHoldings([statement], held)!
    expect(m.rows[2]?.candidate.symbol).toBe('VGWE.DE')
  })

  it('a held ticker read as itself stays', () => {
    const m = mergedHoldings([statement], held)!
    expect(m.rows[0]?.candidate.symbol).toBe('MA')
  })

  it('with nothing held, the row with no listing is missing', () => {
    expect(mergedHoldings([statement])!.missing).toBe(1)
  })

  it('the total of one currency part is not the account total', () => {
    expect(mergedHoldings([statement], held)!.totalEur).toBeNull()
  })

  it('a dollar row counts at its shares times today’s price', () => {
    const m = mergedHoldings([statement], held)!
    expect(m.investedEur).toBeCloseTo(2.5 * 100 + 200, 1)
  })
})
