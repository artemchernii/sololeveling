/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import { expect, test } from 'vitest'

import schema from './schema'
import { tradeRows } from './orderRows'

const modules = import.meta.glob('./**/*.ts')
const ME = 'https://clerk.test|user_me'
const DAY = 86_400_000
const AT = new Date(2026, 11, 4, 12).getTime()

/* A statement's sale whose money the cash list saved already (6 Dec):
   the €150.25 is in once, so the order adds no money row. */
test('a sale its cash list saved is not counted again', async () => {
  const t = convexTest(schema, modules)
  const rows = await t.run(async (ctx) => {
    const accountId = await ctx.db.insert('accounts', {
      ownerId: ME,
      name: 'Broker',
      kinds: ['broker'],
      currencies: ['EUR'],
      ibanTails: [],
      cardTails: [],
      order: 0,
    })
    const account = await ctx.db.get(accountId)
    if (!account) throw new Error('no account')
    const order = (shares: number) => ({
      occurredAt: AT,
      name: 'Test Group',
      side: 'sell' as const,
      shares,
      price: 50.0833,
      currency: 'EUR',
      candidates: [],
    })
    const before = await tradeRows(
      ctx,
      ME,
      account,
      [order(3)],
      'EUR',
      AT - DAY,
    )
    await ctx.db.insert('logs', {
      ownerId: ME,
      area: 'money',
      kind: 'move',
      occurredAt: AT,
      value: 150.25,
      unit: 'eur',
      text: 'Test Group',
      accountId,
      meta: { raw: 'Test Group 4 Dec • Sell Order', merchant: 'Test Group' },
    })
    const after = await tradeRows(
      ctx,
      ME,
      account,
      [order(3), order(1)],
      'EUR',
      AT - DAY,
    )
    return { before, after }
  })
  expect(rows.before.map((r) => r.cents)).toEqual([15025])
  /* The one whose money is saved goes; another order of the day stays. */
  expect(rows.after.map((r) => r.cents)).toEqual([5008])
})
