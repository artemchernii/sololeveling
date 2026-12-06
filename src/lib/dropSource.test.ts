import { describe, expect, test } from 'vitest'

import { OTHER, firstChoice, fromHeader, kindsFor, shapeOf } from './dropSource'

const T212 =
  'Action,Time (UTC),ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share'
const REV_BANK =
  'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance'
const REV_TRADING =
  'Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate'
const REV_CRYPTO = 'Symbol,Type,Quantity,Price,Value,Fees,Date'
const TR =
  '"datetime","date","account_type","category","type","asset_class","name"'

const ACCOUNTS = [
  { id: 't212', institution: 'trading-212' },
  { id: 'rev', institution: 'revolut' },
  { id: 'tr', institution: 'trade-republic' },
  { id: 'bpi', institution: 'bpi' },
]

describe('a dropped file', () => {
  test('each known CSV is told by its first row', () => {
    expect(fromHeader(`${T212}\nBuy,2026-01-02`)).toEqual({
      institution: 'trading-212',
      kind: 'HISTORY CSV',
    })
    expect(fromHeader(`\ufeff${REV_BANK}`)?.kind).toBe('ACCOUNT CSV')
    expect(fromHeader(REV_TRADING)?.kind).toBe('TRADING CSV')
    expect(fromHeader(REV_CRYPTO)?.kind).toBe('CRYPTO CSV')
    expect(fromHeader(TR)?.institution).toBe('trade-republic')
    expect(fromHeader('date,amount,description')).toBeNull()
  })

  test('a known CSV starts on its bank’s one account', () => {
    expect(firstChoice({ shape: 'csv', head: REV_TRADING }, ACCOUNTS)).toEqual({
      accountId: 'rev',
      kind: 'TRADING CSV',
    })
  })

  test('a PDF, a screenshot and a stranger CSV start with no account', () => {
    expect(firstChoice({ shape: 'pdf', head: '' }, ACCOUNTS)).toEqual({
      accountId: null,
      kind: 'STATEMENT PDF',
    })
    expect(firstChoice({ shape: 'image', head: '' }, ACCOUNTS).kind).toBe(
      'SCREENSHOT',
    )
    expect(
      firstChoice({ shape: 'csv', head: 'a,b,c' }, ACCOUNTS).accountId,
    ).toBeNull()
  })

  test('two accounts of the same bank: none is picked for him', () => {
    const two = [...ACCOUNTS, { id: 'rev2', institution: 'revolut' }]
    expect(firstChoice({ shape: 'csv', head: REV_BANK }, two).accountId).toBe(
      null,
    )
  })

  test('dropped on an account: every file is that account’s', () => {
    expect(firstChoice({ shape: 'pdf', head: '' }, ACCOUNTS, 'bpi')).toEqual({
      accountId: 'bpi',
      kind: 'STATEMENT PDF',
    })
  })

  test('no accounts yet, or a known export of a new bank: the file makes it', () => {
    expect(firstChoice({ shape: 'pdf', head: '' }, []).accountId).toBe(OTHER)
    expect(
      firstChoice({ shape: 'csv', head: REV_BANK }, [
        { id: 'bpi', institution: 'bpi' },
      ]),
    ).toEqual({ accountId: OTHER, kind: 'ACCOUNT CSV' })
  })

  test('the picker offers only what the file can be', () => {
    expect(kindsFor('csv', 'revolut')).toEqual([
      'ACCOUNT CSV',
      'TRADING CSV',
      'CRYPTO CSV',
    ])
    expect(kindsFor('csv', 'bpi')).toEqual(['CSV'])
    expect(kindsFor('pdf', 'revolut')).toEqual(['STATEMENT PDF'])
    expect(shapeOf('', 'x.PDF')).toBe('pdf')
    expect(shapeOf('image/png', 'a.png')).toBe('image')
  })
})
