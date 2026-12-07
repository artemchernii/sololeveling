/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { api, internal } from '../_generated/api'
import schema from '../schema'

const modules = import.meta.glob('../**/*.ts')
const ME = 'https://clerk.test|user_me'

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 6, 12) })
})
afterEach(() => {
  vi.useRealTimers()
})

let files = 0
const ADA = {
  symbol: 'ADA-EUR',
  name: 'ADA',
  exchange: 'CCC',
  type: 'CRYPTOCURRENCY',
}
const DAY = 86_400_000

/* Revolut's crypto CSV (6 Dec): read by the model's column map, its buys
   were saved with their whole quantity; its code reader says they are
   coins, whose fee is taken in coins. Dropped again, a buy already saved
   at its whole quantity is the same buy, not a new one. */
test('a coin buy saved before at its whole quantity is not saved again', async () => {
  const t = convexTest(schema, modules)
  await t.run((ctx) =>
    ctx.db.insert('principles', { ownerId: ME, text: 'P', sortOrder: 0 }),
  )
  const me = t.withIdentity({ tokenIdentifier: ME })
  const rev = await me.mutation(api.accounts.create, {
    name: 'Revolut',
    kinds: ['bank', 'broker'],
    currencies: ['EUR'],
  })
  const read = async (crypto: boolean) => {
    const storageId = await t.run(async (ctx) =>
      ctx.storage.store(new Blob([`x ${++files}`], { type: 'image/png' })),
    )
    const started = await me.mutation(api.intake.start, {
      files: [{ storageId, contentType: 'image/png', name: 'x.png', size: 1 }],
    })
    if (!started.ok) throw new Error(started.error)
    await t.mutation(internal.intake.finish, {
      intakeId: started.intakeId,
      kind: 'trades',
      title: 'Revolut · trades',
      institution: 'Revolut',
      trades: [
        {
          occurredAt: Date.now() - 2 * DAY,
          name: 'ADA',
          side: 'buy',
          shares: 200,
          price: 0.25,
          currency: 'EUR',
          fee: 1,
          candidates: [ADA],
          preferred: 0,
          ...(crypto ? { crypto: true } : {}),
        },
      ],
    })
    return started.intakeId
  }
  const confirm = async (intakeId: Awaited<ReturnType<typeof read>>) =>
    me.mutation(api.intake.confirmTrades, {
      intakeId,
      accountId: rev,
      rows: [{ index: 0, candidate: ADA }],
    })
  expect(await confirm(await read(false))).toEqual({ written: 1, skipped: 0 })
  expect(await confirm(await read(true))).toEqual({ written: 0, skipped: 1 })
})
