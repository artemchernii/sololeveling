/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api, internal } from '../_generated/api'
import schema from '../schema'
import { writeTrades } from './write'

const modules = import.meta.glob('../**/*.ts')
const ME = 'https://clerk.test|user_me'

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 7, 12) })
})
afterEach(() => {
  vi.useRealTimers()
})

const DAY = 86_400_000
const SHORT = {
  symbol: 'SHRT.L',
  name: 'Short ETP',
  exchange: 'LSE',
  type: 'ETF',
}

/* 7 Dec: Trading 212 prints a reverse split as the old shares closed and
   fewer opened. Saved as a split of the change, the shares come down and
   what they cost stays: bought, split down, sold — none left. */
test('a reverse split takes shares away and keeps what they cost', async () => {
  const t = convexTest(schema, modules)
  await t.run((ctx) =>
    ctx.db.insert('principles', { ownerId: ME, text: 'P', sortOrder: 0 }),
  )
  const me = t.withIdentity({ tokenIdentifier: ME })
  const account = await me.mutation(api.accounts.create, {
    name: 'Trading 212',
    kinds: ['broker'],
    currencies: ['EUR'],
  })
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob(['x'], { type: 'image/png' })),
  )
  const started = await me.mutation(api.intake.start, {
    files: [{ storageId, contentType: 'image/png', name: 'x.png', size: 1 }],
  })
  if (!started.ok) throw new Error(started.error)
  await t.mutation(internal.intake.finish, {
    intakeId: started.intakeId,
    kind: 'trades',
    title: 'Trading 212 · trades',
  })
  const at = Date.now() - 10 * DAY
  const row = (
    index: number,
    side: 'buy' | 'sell' | 'split',
    shares: number,
    price: number,
    days: number,
  ) => ({
    index,
    trade: {
      occurredAt: at + days * DAY,
      name: 'Short ETP',
      side,
      shares,
      price,
      currency: 'EUR',
    },
    candidate: SHORT,
  })
  const done = await t.run(async (ctx) => {
    const acc = await ctx.db.get(account)
    if (acc === null) throw new Error('no account')
    return writeTrades(
      ctx,
      ME,
      acc,
      started.intakeId,
      [row(0, 'buy', 300, 0.2, 0), row(1, 'split', -299, 0, 1)],
      true,
    )
  })
  expect(done).toEqual({ written: 2, skipped: 0 })
  const p = await me.query(api.aggregate.positions, {})
  expect(p.rows[0]).toMatchObject({ shares: 1, paid: 60 })
})
