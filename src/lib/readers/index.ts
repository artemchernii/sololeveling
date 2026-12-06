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
  | { source: 'csv'; institution: string; reading: CsvReading }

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
  return { source: 'csv', institution, reading }
}

/* The name a code reader signs its reading with ("Trade Republic’s own
   columns", the first, 22 Nov). */
const OWN = '’s own columns'

export const codeReaderName = (institution: string) => `${institution}${OWN}`

/** A reading made in code: never reused for a re-drop. */
export const isCodeReader = (model: string | undefined) =>
  model?.endsWith(OWN) ?? false
