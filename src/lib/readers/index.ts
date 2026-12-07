import type { CsvReading } from '../csvLayout'
import { fromHeader } from '../dropSource'
import {
  readRevolutAccount,
  readRevolutCrypto,
  readRevolutTrading,
  REVOLUT_INSTITUTION,
} from './revolut'
import { readTrCsv } from './tradeRepublic'
import type { TrCsvReading } from './tradeRepublic'
import { readTrading212, T212_INSTITUTION } from './trading212'

/* One reader per bank and file (spec docs/specs/2026-12-06-drop-source.md,
   slices 2–3): a CSV whose header is one we have seen is read in code,
   with no model, no remembered column map and no reused reading — a code
   reader costs nothing, so a re-drop reads again and a fix to a reader
   reaches the next drop. */

export type KnownCsv =
  | { source: 'trade-republic'; reading: TrCsvReading }
  | {
      source: 'csv'
      institution: string
      reading: CsvReading
      /** A broker's whole trade history: checked by its shares. */
      history: boolean
    }

/** A CSV from one of his banks, read by its own reader; else null. */
export function readKnownCsv(
  header: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): KnownCsv | null {
  const tr = readTrCsv(header, rows)
  if (tr !== null) return { source: 'trade-republic', reading: tr }
  const found = fromHeader(header.join(','))
  if (found === null) return null
  const read =
    found.institution === 'trading-212'
      ? readTrading212
      : found.kind === 'ACCOUNT CSV'
        ? readRevolutAccount
        : found.kind === 'TRADING CSV'
          ? readRevolutTrading
          : found.kind === 'CRYPTO CSV'
            ? readRevolutCrypto
            : null
  const reading = read?.(header, rows) ?? null
  if (reading === null) return null
  const institution =
    found.institution === 'trading-212' ? T212_INSTITUTION : REVOLUT_INSTITUTION
  return {
    source: 'csv',
    institution,
    reading,
    history: found.institution === 'trading-212',
  }
}

/* The name a code reader signs its reading with ("Trade Republic’s own
   columns", the first, 22 Nov). */
const OWN = '’s own columns'

export const codeReaderName = (institution: string) => `${institution}${OWN}`

/** A reading made in code: never reused for a re-drop. */
export const isCodeReader = (model: string | undefined) =>
  model?.endsWith(OWN) ?? false

/** Rows a short trade list keeps in its own intake row. */
export const TRADES_INLINE = 300

/**
 * A trade file read as a history — kept row by row, checked company by
 * company against the account's shares — or as a short list. A Trading
 * 212 history is always a history (6 Dec: his newer file read under the
 * short list's limit with no split, went to the short list, and his older
 * file was checked alone against the account). Coins stay in the list: a history row has
 * no place for a coin's fee.
 */
export function keptAsHistory(
  reading: {
    trades: ReadonlyArray<{ crypto?: boolean }>
    splits: ReadonlyArray<unknown>
  },
  history: boolean,
): boolean {
  if (reading.trades.some((t) => t.crypto)) return false
  return (
    history ||
    reading.trades.length > TRADES_INLINE ||
    reading.splits.length > 0
  )
}
