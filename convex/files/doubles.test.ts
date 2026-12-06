/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import { expect, test } from 'vitest'

import schema from '../schema'
import { sharesOfTrades, takeBackDoubles } from './doubles'

const modules = import.meta.glob('../**/*.ts')
const ME = 'https://clerk.test|user_me'
const DAY = 86_400_000
const NOW = Date.UTC(2026, 11, 6)

/* Made-up companies and counts. Fund A: the account holds 10, an older
   drop saved 10 and this drop saved its 10 again — taken back. Fund B:
   the account holds 4, this drop saved its 4 — kept. */
test('a company the save doubled is taken back; a right one stays', async () => {
  const t = convexTest(schema, modules)
  const result = await t.run(async (ctx) => {
    const accountId = await ctx.db.insert('accounts', {
      ownerId: ME,
      name: 'Broker',
      kinds: ['broker'],
      currencies: ['EUR'],
      ibanTails: [],
      cardTails: [],
      order: 0,
    })
    const fund = (symbol: string, name: string) =>
      ctx.db.insert('instruments', {
        ownerId: ME,
        symbol,
        name,
        exchange: 'LSE',
        currency: 'EUR',
        type: 'ETF',
      })
    const a = await fund('AAA.L', 'Fund A')
    const b = await fund('BBB.L', 'Fund B')
    for (const [instrumentId, shares] of [
      [a, 10],
      [b, 4],
    ] as const)
      await ctx.db.insert('holdings', {
        ownerId: ME,
        accountId,
        instrumentId,
        shares,
        asOf: NOW,
      })
    const sum = (name: string, net: number) => ({
      name,
      net,
      buys: 1,
      sells: 0,
      rows: 1,
      late: [],
    })
    const intake = (title: string, sums: Array<ReturnType<typeof sum>>) =>
      ctx.db.insert('intakes', {
        ownerId: ME,
        storageIds: [],
        status: 'done',
        kind: 'trades',
        title,
        accountId,
        historyTrades: sums.length,
        historyShares: { from: NOW - 300 * DAY, to: NOW - 200 * DAY, sums },
        historyFound: [],
      } as never)
    const older = await intake('older', [sum('Fund A', 10)])
    const drop = await intake('drop', [sum('Fund A', 10), sum('Fund B', 4)])
    const trade = (
      instrumentId: typeof a,
      shares: number,
      importId: typeof drop,
    ) =>
      ctx.db.insert('trades', {
        ownerId: ME,
        accountId,
        instrumentId,
        side: 'buy',
        shares,
        priceEur: 10,
        occurredAt: NOW - 250 * DAY,
        importId,
      })
    await trade(a, 10, older)
    await trade(a, 10, drop)
    await trade(b, 4, drop)
    const histories = (await ctx.db.query('intakes').collect()).filter(
      (i) => i._id === drop,
    )
    const { doubled, removed, symbols } = await takeBackDoubles(
      ctx,
      ME,
      accountId,
      histories,
    )
    const left = await ctx.db.query('trades').collect()
    return {
      doubled,
      removed,
      symbols,
      a: sharesOfTrades(left.filter((x) => x.instrumentId === a)),
      b: sharesOfTrades(left.filter((x) => x.instrumentId === b)),
    }
  })
  expect(result.doubled).toEqual([{ name: 'Fund A', after: 20, account: 10 }])
  expect(result.removed).toBe(1)
  expect(result.symbols).toEqual(['AAA.L'])
  expect(result.a).toBe(10)
  expect(result.b).toBe(4)
})

test('shares of saved trades: sells out', () => {
  expect(
    sharesOfTrades([
      { side: 'buy', shares: 3 },
      { side: 'sell', shares: 1.25 },
    ]),
  ).toBe(1.75)
})
