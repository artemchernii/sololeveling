/* A pocket's balance at the end of each day (Treasury, 27 Sep — the
   Overview chart and the account cards' lines). From his own rows only: the
   nearest reading, and what moved between it and the day. After a reading
   the moves are added; before the first one they are taken back off it. A
   day before anything he has told the app is null — never a flat line
   drawn into the past.

   A statement's own rows sit inside its closing reading (they are what
   made it), so a row read off a file within GRACE after a reading counts
   as before it — the rule balances already follow (aggregate.movedSince).
   A bank's own answer (a sync) is a balance at that moment, not a closing
   one: a file row dated after it counts after it (6 Dec). */

import { BOOKED_LATER_MS, reach } from './balanceRule'
import type { RuleRow } from './balanceRule'

export const HISTORY_GRACE_MS = 12 * 3_600_000

export type Reading = {
  at: number
  value: number
  /** Money the bank showed as pending with this balance, signed — the
      balance has it taken off, no row itemises it yet. */
  pending?: number
  /** The bank's own answer at that moment, not a statement's closing
      balance: no row dated after it sits inside it. */
  sync?: boolean
}
export type Move = { at: number; cents: number; fromFile: boolean }

const after = (m: Move, r: Reading) =>
  m.at > r.at &&
  !(r.sync !== true && m.fromFile && m.at <= r.at + HISTORY_GRACE_MS)

export function balanceSeries(
  dayEnds: ReadonlyArray<number>,
  readingsIn: ReadonlyArray<Reading>,
  movesIn: ReadonlyArray<Move>,
  /* A wallet of notes (1 Oct, his pick): no statement will ever take it
     further back, so its earliest balance is drawn flat before it rather
     than the line jumping on the day he first typed it. */
  carryBack = false,
): Array<number | null> {
  const readings = [...readingsIn].sort((a, b) => a.at - b.at)
  const moves = [...movesIn].sort((a, b) => a.at - b.at)
  if (readings.length === 0) return dayEnds.map(() => null)
  const start = Math.min(readings[0].at, moves.at(0)?.at ?? Infinity)
  const series = known(dayEnds, readings, moves, start)
  const first = series.find((x) => x !== null)
  return carryBack && first !== undefined
    ? series.map((x) => x ?? first)
    : series
}

function known(
  dayEnds: ReadonlyArray<number>,
  readings: ReadonlyArray<Reading>,
  moves: ReadonlyArray<Move>,
  start: number,
): Array<number | null> {
  return dayEnds.map((end) => {
    if (end < start) return null
    let anchor: Reading | undefined
    for (const r of readings) if (r.at <= end) anchor = r
    if (anchor) {
      const a = anchor
      let cents = Math.round(a.value * 100)
      for (const m of moves) if (m.at <= end && after(m, a)) cents += m.cents
      return cents / 100
    }
    const first = readings[0]
    let cents = Math.round(first.value * 100)
    for (const m of moves) if (m.at > end && !after(m, first)) cents -= m.cents
    return cents / 100
  })
}

/* ---- Does it add up? -------------------------------------------------- */

/* A bank's balance is an observation and its rows are the ledger (1 Oct,
   PLAN A.5): balance then, plus the rows between, should be balance now.
   His ActivoBank screenshot lost one −€100 row off its edge; the two
   balances around it are what say so. */

export type Gap = {
  /** The earlier reading and the later one it should have reached. */
  from: number
  to: number
  /** What the rows between say it should be, and what was read. */
  expected: number
  read: number
  /** read − expected: negative when money left that no row shows. */
  missing: number
}

/** One pair of readings checked: the earlier balance, the rows between
    and their sum, and what the later one read. `missing` is 0 when it
    adds up — or when the difference is explained: `bookedLater`, rows
    the balance already had that the bank dates after it; `pendingPart`,
    money the bank showed pending with the balance. */
export type Check = Gap & {
  fromValue: number
  rows: number
  sum: number
  bookedLater: { amount: number; at: number } | null
  pendingPart: number | null
}

export function balanceChecks(
  readingsIn: ReadonlyArray<Reading>,
  moves: ReadonlyArray<Move>,
): Array<Check> {
  const readings = [...readingsIn].sort((a, b) => a.at - b.at)
  const checks: Array<Check> = []
  const id = new Map(moves.map((m, i) => [m, i]))
  const row = (m: Move): RuleRow => ({
    id: id.get(m) ?? -1,
    at: m.at,
    cents: m.cents,
  })
  /* Rows a balance already counted: not counted again after it. */
  const counted = new Set<number>()
  /* Rows a balance had not seen yet: counted in the next check. */
  let carried = new Set<number>()
  for (let i = 1; i < readings.length; i++) {
    const a = readings[i - 1]
    const b = readings[i]
    const between = moves.filter(
      (m, j) =>
        (carried.has(j) || (after(m, a) && !after(m, b))) && !counted.has(j),
    )
    const r = reach({
      was: { cents: Math.round(a.value * 100) },
      to: {
        at: b.at,
        cents: Math.round(b.value * 100),
        pending: Math.round((b.pending ?? 0) * 100),
      },
      rows: between.map(row),
      later: moves
        .filter(
          (m, j) =>
            after(m, b) && m.at <= b.at + BOOKED_LATER_MS && !counted.has(j),
        )
        .map(row),
    })
    for (const m of r.bookedLater) counted.add(m.id)
    carried = new Set(r.carried.map((m) => m.id))
    const sum = r.nowCents - Math.round(a.value * 100)
    const read = Math.round(b.value * 100)
    const gap = read - r.nowCents
    checks.push({
      from: a.at,
      to: b.at,
      fromValue: a.value,
      rows: r.counted.length,
      sum: sum / 100,
      expected: r.nowCents / 100,
      read: read / 100,
      missing: r.state === 'ok' ? 0 : gap / 100,
      bookedLater: r.bookedLater.length
        ? { amount: gap / 100, at: r.bookedLater[0].at }
        : null,
      pendingPart: r.pendingTo === null ? null : r.pendingTo / 100,
    })
  }
  /* Money the bank booked on the other side of a balance than the rows'
     day says (6 Dec: two card payments in the morning balance of their
     day, the rows dated at noon): a gap and the
     same gap back within BOOKED_LATER_MS are one thing, and add up. */
  for (let i = 0; i < checks.length; i++) {
    const a = checks[i]
    if (a.missing === 0) continue
    const j = checks.findIndex(
      (b, k) =>
        k > i &&
        b.missing !== 0 &&
        Math.round((a.missing + b.missing) * 100) === 0 &&
        b.to - a.to <= BOOKED_LATER_MS,
    )
    if (j < 0) continue
    checks[i] = { ...a, missing: 0 }
    checks[j] = { ...checks[j], missing: 0 }
  }
  return checks
}

export function balanceGaps(
  readings: ReadonlyArray<Reading>,
  moves: ReadonlyArray<Move>,
): Array<Gap> {
  return balanceChecks(readings, moves)
    .filter((c) => c.missing !== 0)
    .map(({ from, to, expected, read, missing }) => ({
      from,
      to,
      expected,
      read,
      missing,
    }))
}

/** The reading a row on `at` sits inside: a row typed there changes no
    balance after it, because that balance already counted it. */
export function coveredBy(
  at: number,
  readings: ReadonlyArray<Reading>,
): Reading | null {
  let latest: Reading | null = null
  for (const r of readings)
    if (r.at >= at && (!latest || r.at < latest.at)) latest = r
  return latest
}
