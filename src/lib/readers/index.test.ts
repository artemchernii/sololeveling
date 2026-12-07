import { describe, expect, test } from 'vitest'

import { codeReaderName, isCodeReader, keptAsHistory, readKnownCsv } from '.'
import { TR_CSV_READER } from './tradeRepublic'

const T212 =
  'Action,Time (UTC),ISIN,Ticker,Name,ID,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total)'.split(
    ',',
  )
const TR =
  'datetime,date,account_type,category,type,asset_class,name,symbol,shares,price,amount,fee,tax,currency,original_amount,original_currency,fx_rate,description,transaction_id'.split(
    ',',
  )
const cols = (line: string) => line.split(',')

describe('a known CSV goes to its own reader', () => {
  test('Trading 212, Revolut ×3 and Trade Republic by their header', () => {
    expect(readKnownCsv(T212, [])).toMatchObject({
      source: 'csv',
      institution: 'Trading 212',
      reading: { kind: 'trades' },
    })
    expect(
      readKnownCsv(
        cols(
          'Type,Product,Started Date,Completed Date,Description,Amount,Fee,Currency,State,Balance',
        ),
        [],
      ),
    ).toMatchObject({
      institution: 'Revolut',
      reading: { kind: 'transactions' },
    })
    expect(
      readKnownCsv(
        cols(
          'Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate',
        ),
        [],
      ),
    ).toMatchObject({ institution: 'Revolut', reading: { kind: 'trades' } })
    expect(
      readKnownCsv(cols('Symbol,Type,Quantity,Price,Value,Fees,Date'), []),
    ).toMatchObject({ institution: 'Revolut', reading: { kind: 'trades' } })
    expect(readKnownCsv(TR, [])).toMatchObject({ source: 'trade-republic' })
  })

  test('an unknown CSV is left to the model', () => {
    expect(readKnownCsv(cols('Date,Amount,Description'), [])).toBeNull()
  })

  test('every code reader is known as one, so it is never reused', () => {
    expect(isCodeReader(TR_CSV_READER)).toBe(true)
    expect(isCodeReader(codeReaderName('Revolut'))).toBe(true)
    expect(isCodeReader('Claude Haiku 5.5')).toBe(false)
    expect(isCodeReader('its remembered columns')).toBe(false)
    expect(isCodeReader(undefined)).toBe(false)
  })
})

describe('a trade file kept as a history, with its shares check', () => {
  const reading = (trades: number, splits = 0) => ({
    trades: Array.from({ length: trades }, () => ({ crypto: false })),
    splits: Array.from({ length: splits }, () => ({})),
  })
  /* 6 Dec: his newer Trading 212 file read under the short list's limit
     and no split (the reverse split left out), went to the short list,
     and his older file was checked alone against the account. */
  test('a Trading 212 history is a history however short', () => {
    expect(keptAsHistory(reading(250), true)).toBe(true)
    expect(keptAsHistory(reading(3), true)).toBe(true)
  })
  test('another file: a long list or a split', () => {
    expect(keptAsHistory(reading(14), false)).toBe(false)
    expect(keptAsHistory(reading(301), false)).toBe(true)
    expect(keptAsHistory(reading(14, 1), false)).toBe(true)
  })
  test('coins stay in the list', () => {
    expect(
      keptAsHistory({ trades: [{ crypto: true }], splits: [] }, false),
    ).toBe(false)
  })
})
