/* How many rows of a dropped history are already saved (7 Dec: a re-drop
   of his Trading 212 files said every row was "to save", though saving
   would have skipped nearly all of them). The rule is the save's own
   (convex/files/write.ts writeTrades): same side, same shares to six
   places, within two days, each saved row answering for one row only.
   The save also weighs the price; a count of rows already added does not
   need it. Pure: convex/files/historySaved.ts reads the rows. */

const DAY = 86_400_000
const NEAR = 2 * DAY + 3_600_000

export type TwinRow = {
  occurredAt: number
  side: 'buy' | 'sell' | 'split' | 'reward'
  shares: number
}

export type SavedTrade = {
  _id: string
  occurredAt: number
  side: 'buy' | 'sell'
  shares: number
  split?: boolean
  reward?: boolean
}

const sideOf = (t: SavedTrade) =>
  t.reward ? 'reward' : t.split ? 'split' : t.side

export function alreadySaved(
  rows: ReadonlyArray<TwinRow>,
  saved: ReadonlyArray<SavedTrade>,
): number {
  const claimed = new Set<string>()
  /* By shares to six places, so his thousands of rows are not each
     compared with every saved trade. */
  const key = (shares: number) => Math.round(shares * 1e6)
  const by = new Map<number, Array<SavedTrade>>()
  for (const x of saved) {
    const list = by.get(key(x.shares)) ?? []
    list.push(x)
    by.set(key(x.shares), list)
  }
  let n = 0
  for (const r of [...rows].sort((a, b) => a.occurredAt - b.occurredAt)) {
    const k = key(r.shares)
    const near = [k - 1, k, k + 1].flatMap((i) => by.get(i) ?? [])
    const twin = near.find(
      (x) =>
        !claimed.has(x._id) &&
        sideOf(x) === r.side &&
        Math.abs(x.shares - r.shares) < 1e-6 &&
        Math.abs(x.occurredAt - r.occurredAt) <= NEAR,
    )
    if (twin === undefined) continue
    claimed.add(twin._id)
    n++
  }
  return n
}
