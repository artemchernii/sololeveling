/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import { expect, test } from 'vitest'

import { internal } from './_generated/api'
import schema from './schema'
import { fractional } from './files/write'

const modules = import.meta.glob('./**/*.ts')
const ME = 'https://clerk.test|user_me'

test('a drop is taken back: its trades only, nothing else', async () => {
  const t = convexTest(schema, modules)
  const { a, b } = await t.run(async (ctx) => {
    const accountId = await ctx.db.insert('accounts', {
      ownerId: ME,
      name: 'Broker',
      kinds: ['broker'],
      currencies: ['EUR'],
      ibanTails: [],
      cardTails: [],
      order: 0,
    })
    const instrumentId = await ctx.db.insert('instruments', {
      ownerId: ME,
      symbol: 'TEST.L',
      name: 'Test fund',
      exchange: 'LSE',
      currency: 'EUR',
      type: 'ETF',
    })
    const intake = (n: string) =>
      ctx.db.insert('intakes', {
        ownerId: ME,
        storageIds: [],
        status: 'done',
        kind: 'trades',
        title: n,
        accountId,
      } as never)
    const drop = await intake('drop')
    const older = await intake('older drop')
    const trade = (importId?: typeof drop) =>
      ctx.db.insert('trades', {
        ownerId: ME,
        accountId,
        instrumentId,
        side: 'buy',
        shares: 1.234567,
        priceEur: 10,
        occurredAt: 1,
        ...(importId ? { importId } : {}),
      })
    await trade(drop)
    await trade(drop)
    await trade(older)
    await trade()
    return { a: drop, b: older }
  })
  expect(await t.mutation(internal.dropImport.run, { intakeIds: [a] })).toEqual(
    { removed: 2 },
  )
  const left = await t.run((ctx) => ctx.db.query('trades').collect())
  expect(left.map((x) => x.importId ?? null)).toEqual([b, null])
  /* The position's ledger holds the two left, not four. */
  const ledger = await t.run((ctx) => ctx.db.query('ledgers').collect())
  expect(ledger.flatMap((l) => l.shares)).toHaveLength(2)
})

test('a fraction of a share to six places marks one trade', () => {
  expect(fractional(16.23489914)).toBe(true)
  expect(fractional(2.5)).toBe(false)
  expect(fractional(10)).toBe(false)
})

test('rows a drop wrote twice are taken out, the rest stay', async () => {
  const t = convexTest(schema, modules)
  const ids = await t.run(async (ctx) => {
    const row = (value: number) =>
      ctx.db.insert('logs', {
        ownerId: ME,
        area: 'money',
        kind: 'move',
        value,
        unit: 'eur',
        occurredAt: 1,
        text: 'Top-up',
      })
    return [await row(200), await row(-200), await row(202.02)]
  })
  expect(
    await t.mutation(internal.dropImport.logs, { logIds: ids.slice(0, 2) }),
  ).toEqual({ removed: 2 })
  const left = await t.run((ctx) => ctx.db.query('logs').collect())
  expect(left.map((l) => l.value)).toEqual([202.02])
})
