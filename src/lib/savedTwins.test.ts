import { describe, expect, test } from 'vitest'

import { alreadySaved } from './savedTwins'

const DAY = 86_400_000
const T0 = new Date(2026, 0, 10, 12).getTime()

/* A history dropped again (7 Dec): its rows already saved, from an
   earlier drop or the broker's sync, are counted as already added —
   made-up rows in the shape of his Trading 212 history. */
describe('rows of a history already saved', () => {
  const saved = [
    { _id: 'a', occurredAt: T0, side: 'buy' as const, shares: 0.123456 },
    { _id: 'b', occurredAt: T0 + DAY, side: 'sell' as const, shares: 2 },
    {
      _id: 'c',
      occurredAt: T0 + 2 * DAY,
      side: 'buy' as const,
      shares: 3,
      split: true,
    },
  ]

  test('same side and shares within two days is the same row', () => {
    expect(
      alreadySaved(
        [
          { occurredAt: T0 + 3_600_000, side: 'buy', shares: 0.123456 },
          { occurredAt: T0 + 2 * DAY, side: 'sell', shares: 2 },
          { occurredAt: T0 + 2 * DAY, side: 'split', shares: 3 },
        ],
        saved,
      ),
    ).toBe(3)
  })

  test('other shares, another side or days apart are new', () => {
    expect(
      alreadySaved(
        [
          { occurredAt: T0, side: 'buy', shares: 0.123457 },
          { occurredAt: T0 + DAY, side: 'buy', shares: 2 },
          { occurredAt: T0 + 5 * DAY, side: 'sell', shares: 2 },
          { occurredAt: T0 + 2 * DAY, side: 'buy', shares: 3 },
        ],
        saved,
      ),
    ).toBe(0)
  })

  test('each saved row answers for one row only', () => {
    expect(
      alreadySaved(
        [
          { occurredAt: T0, side: 'buy', shares: 0.123456 },
          { occurredAt: T0, side: 'buy', shares: 0.123456 },
        ],
        saved,
      ),
    ).toBe(1)
  })
})
