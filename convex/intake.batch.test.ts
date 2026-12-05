/// <reference types="vite/client" />
import { convexTest } from 'convex-test'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

import { api, internal } from './_generated/api'
import schema from './schema'
import type { Id } from './_generated/dataModel'

const modules = import.meta.glob('./**/*.ts')

const ME = 'https://clerk.test|user_me'
const SOMEONE_ELSE = 'https://clerk.test|user_them'

/* UPDATE ALL (3 Oct): many statements dropped at once, one intake each,
   reviewed per account and applied together. Fake timers so no scheduled
   reading reaches the model. */
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 9, 3, 12) })
})
afterEach(() => {
  vi.useRealTimers()
})

let bytes = 0

async function setup() {
  const t = convexTest(schema, modules)
  /* Artem: the deploy key seeded his principles (profiles.ts isOwner). */
  await t.run((ctx) =>
    ctx.db.insert('principles', { ownerId: ME, text: 'P', sortOrder: 0 }),
  )
  return {
    t,
    me: t.withIdentity({ tokenIdentifier: ME }),
    them: t.withIdentity({ tokenIdentifier: SOMEONE_ELSE }),
  }
}

type T = Awaited<ReturnType<typeof setup>>['t']

async function stored(t: T, name: string, contentType = 'application/pdf') {
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob([`file ${++bytes}`], { type: contentType })),
  )
  return { storageId, contentType, name, size: 10 }
}

const day = (m: number, d: number) => new Date(2026, m - 1, d, 12).getTime()

describe('startBatch', () => {
  test('one intake per file, tied to the batch; the batch shows each', async () => {
    const { t, me } = await setup()
    const files = [
      await stored(t, 'extrato_BPI_2026-08.pdf'),
      await stored(t, 'extrato_BPI_2026-09.pdf'),
      await stored(t, 'revolut.csv', 'text/csv'),
    ]
    const started = await me.mutation(api.intake.startBatch, { files })
    if (!started.ok) throw new Error(started.error)
    const view = await me.query(api.intake.batch, { batchId: started.batchId })
    expect(view.status).toBe('open')
    expect(view.files.map((f) => [f.name, f.status])).toEqual([
      ['extrato_BPI_2026-08.pdf', 'reading'],
      ['extrato_BPI_2026-09.pdf', 'reading'],
      ['revolut.csv', 'reading'],
    ])
    expect(await me.query(api.intake.openBatch, {})).toBe(started.batchId)
  })

  test('refused whole when one file cannot be read — and its files are gone', async () => {
    const { t, me } = await setup()
    const good = await stored(t, 'a.pdf')
    const bad = await stored(t, 'notes.txt', 'text/plain')
    const r = await me.mutation(api.intake.startBatch, { files: [good, bad] })
    expect(r).toEqual({
      ok: false,
      error: 'notes.txt is not a PDF, a CSV or a screenshot.',
    })
    const left = await t.run((ctx) => ctx.db.system.get(good.storageId))
    expect(left).toBeNull()
    const intakes = await t.run((ctx) => ctx.db.query('intakes').collect())
    expect(intakes).toEqual([])
  })

  test('counts only the files the model reads against the month', async () => {
    const { t, me } = await setup()
    /* 38 PDFs read this month already. */
    await t.run(async (ctx) => {
      for (let i = 0; i < 38; i++)
        await ctx.db.insert('intakes', {
          ownerId: ME,
          storageIds: [],
          status: 'done',
          files: [{ name: 'x.pdf', size: 1, contentType: 'application/pdf' }],
        })
    })
    const csvs = [
      await stored(t, 'a.csv', 'text/csv'),
      await stored(t, 'b.csv', 'text/csv'),
      await stored(t, 'c.csv', 'text/csv'),
    ]
    const two = [await stored(t, 'a.pdf'), await stored(t, 'b.pdf')]
    const ok = await me.mutation(api.intake.startBatch, {
      files: [...csvs, ...two],
    })
    expect(ok.ok).toBe(true)
    const one = await stored(t, 'c.pdf')
    const over = await me.mutation(api.intake.startBatch, { files: [one] })
    expect(over).toEqual({
      ok: false,
      error:
        "That's 1 files to read and 0 reads left this month (40 in 30 days).",
    })
  })

  test('another owner cannot open my batch', async () => {
    const { t, me, them } = await setup()
    const started = await me.mutation(api.intake.startBatch, {
      files: [await stored(t, 'a.pdf')],
    })
    if (!started.ok) throw new Error(started.error)
    await expect(
      them.query(api.intake.batch, { batchId: started.batchId }),
    ).rejects.toThrow('No such batch')
    expect(await them.query(api.intake.openBatch, {})).toBeNull()
  })

  test('a read file shows the account it is heading for and the days it covers', async () => {
    const { t, me } = await setup()
    const bpi = await me.mutation(api.accounts.create, {
      name: 'BPI',
      kinds: ['bank'],
      currencies: ['EUR'],
      ibanTails: ['4410'],
    })
    const started = await me.mutation(api.intake.startBatch, {
      files: [await stored(t, 'extrato.pdf')],
    })
    if (!started.ok) throw new Error(started.error)
    const [file] = (
      await me.query(api.intake.batch, { batchId: started.batchId })
    ).files
    await t.mutation(internal.intake.finish, {
      intakeId: file.intakeId,
      kind: 'transactions',
      title: 'BPI statement',
      institution: 'Banco BPI',
      accountTail: '4410',
      transactions: [
        row(9, 2, 'Pingo Doce', -31.74),
        row(9, 28, 'EDP Comercial', -48.2),
      ],
      positions: undefined,
      balance: undefined,
    })
    const [read] = (
      await me.query(api.intake.batch, { batchId: started.batchId })
    ).files
    expect(read).toMatchObject({
      status: 'ready',
      accountId: bpi,
      rows: 2,
      from: day(9, 2),
      to: day(9, 28),
    })
  })
})

function row(m: number, d: number, merchant: string, amount: number) {
  return {
    occurredAt: day(m, d),
    merchant,
    raw: merchant,
    amount,
    currency: 'EUR',
    pending: false,
    self: false,
  }
}

/* A read statement in a batch, as the reader leaves it — inserted, so no
   scheduled reading ever runs in a test. */
async function readFile(
  t: T,
  batchId: Id<'batches'>,
  f: {
    name: string
    institution: string
    accountTail?: string
    rows: Array<ReturnType<typeof row>>
    balance?: { m: number; d: number; value: number }
  },
) {
  return await t.run((ctx) =>
    ctx.db.insert('intakes', {
      ownerId: ME,
      batchId,
      storageIds: [],
      status: 'ready',
      kind: 'transactions',
      title: f.name,
      institution: f.institution,
      accountTail: f.accountTail,
      files: [{ name: f.name, size: 1, contentType: 'application/pdf' }],
      transactions: f.rows,
      balance: f.balance
        ? {
            currency: 'EUR',
            value: f.balance.value,
            asOf: day(f.balance.m, f.balance.d),
          }
        : undefined,
    }),
  )
}

async function emptyBatch(t: T) {
  return await t.run((ctx) =>
    ctx.db.insert('batches', {
      ownerId: ME,
      status: 'open',
      leftOut: [],
      quietMonths: [],
      moves: [],
      extras: [],
      dismissed: [],
    }),
  )
}

const self = (r: ReturnType<typeof row>, counterparty?: string) => ({
  ...r,
  self: true,
  counterparty,
})

async function accountsOf(me: Awaited<ReturnType<typeof setup>>['me']) {
  const bpi = await me.mutation(api.accounts.create, {
    name: 'BPI',
    kinds: ['bank'],
    currencies: ['EUR'],
    ibanTails: ['4410'],
  })
  const act = await me.mutation(api.accounts.create, {
    name: 'ActivoBank',
    kinds: ['bank'],
    currencies: ['EUR'],
    ibanTails: ['3402'],
  })
  return { bpi, act }
}

describe('batchReview and apply', () => {
  test('per account: months, new rows, balances; a transfer across two files paired and written once', async () => {
    const { t, me } = await setup()
    const { bpi, act } = await accountsOf(me)
    const batchId = await emptyBatch(t)
    await readFile(t, batchId, {
      name: 'bpi-aug.pdf',
      institution: 'Banco BPI',
      accountTail: '4410',
      rows: [row(8, 4, 'Pingo Doce', -40)],
      balance: { m: 8, d: 31, value: 1000 },
    })
    await readFile(t, batchId, {
      name: 'bpi-sep.pdf',
      institution: 'Banco BPI',
      accountTail: '4410',
      rows: [row(9, 2, 'EDP', -50), self(row(9, 3, 'TRF P/ ACTIVOBANK', -500))],
      balance: { m: 9, d: 30, value: 450 },
    })
    await readFile(t, batchId, {
      name: 'act-sep.pdf',
      institution: 'ActivoBank',
      accountTail: '3402',
      rows: [self(row(9, 4, 'TRF FROM BPI', 500)), row(9, 9, 'Vodafone', -10)],
      balance: { m: 9, d: 30, value: 690 },
    })
    const r = await me.query(api.intake.batchReview, { batchId })
    expect(r.ready).toBe(true)
    expect(r.months.at(-1)).toBe('2026-09')
    const [b, a] = r.accounts
    expect(b).toMatchObject({
      accountId: bpi,
      fresh: 3,
      had: 0,
      first: { value: 1000 },
      last: { value: 450 },
      gaps: 0,
    })
    expect(b.months.slice(-2)).toEqual(['add', 'add'])
    expect(a).toMatchObject({ accountId: act, fresh: 2 })
    expect(r.moves).toEqual([
      {
        fromAccountId: bpi,
        toAccountId: act,
        amount: 500,
        occurredAt: day(9, 3),
        days: 1,
        had: false,
      },
    ])
    expect(r.asks).toEqual([])

    await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) })
    await t.finishAllScheduledFunctions(vi.runAllTimers)

    const logs = await t.run((ctx) => ctx.db.query('logs').collect())
    const moves = logs.filter((l) => l.kind === 'move')
    expect(moves.map((l) => [l.accountId, l.value])).toEqual([
      [bpi, -500],
      [act, 500],
    ])
    expect(logs.filter((l) => l.kind === 'expense')).toHaveLength(3)
    const view = await me.query(api.intake.batch, { batchId })
    expect(view.status).toBe('done')
    expect(view.applied).toMatchObject({ intakes: 3, accounts: 2 })
    /* One line an account on the landed screen: what each one got. */
    const by = view.applied?.byAccount ?? []
    expect(by.map((x) => x.accountId).sort()).toEqual([bpi, act].sort())
    expect(by.reduce((n, x) => n + x.rows, 0)).toBe(view.applied?.rows)
    /* And what they were (9 Oct): statements bring movements. */
    expect(by.every((x) => x.movements === x.rows && !x.trades)).toBe(true)
    const bal = await me.query(api.aggregate.balances, {})
    expect(bal.accounts.map((x) => x.cashEur)).toEqual([450, 690])
  })

  test('a month with no buy is not a statement missing', async () => {
    const { t, me } = await setup()
    const { bpi } = await accountsOf(me)
    const batchId = await emptyBatch(t)
    const gold = {
      name: 'XAU',
      side: 'buy' as const,
      price: 3600,
      currency: 'EUR',
      preferred: 0,
      candidates: [
        { symbol: 'GC=F', name: 'Gold', exchange: 'CMX', type: 'FUTURE' },
      ],
    }
    await t.run((ctx) =>
      ctx.db.insert('intakes', {
        ownerId: ME,
        batchId,
        accountId: bpi,
        storageIds: [],
        status: 'ready',
        kind: 'trades',
        title: 'Buy XAU',
        files: [{ name: 'gold.png', size: 1, contentType: 'image/png' }],
        trades: [
          { ...gold, occurredAt: day(4, 16), shares: 0.06, fee: 1.22 },
          { ...gold, occurredAt: day(6, 10), shares: 0.07 },
        ],
      }),
    )
    const r = await me.query(api.intake.batchReview, { batchId })
    expect(r.asks.filter((x) => x.kind === 'hole')).toEqual([])
    /* The buys as read, with their ticker — and none for another user. */
    expect(await me.query(api.intake.batchBuys, { batchId })).toEqual([
      {
        accountId: bpi,
        intakeId: expect.any(String),
        name: 'XAU',
        institution: null,
        occurredAt: day(4, 16),
        side: 'buy',
        shares: 0.06,
        price: 3600,
        fee: 1.22,
        currency: 'EUR',
        symbol: 'GC=F',
      },
      {
        accountId: bpi,
        intakeId: expect.any(String),
        name: 'XAU',
        institution: null,
        occurredAt: day(6, 10),
        side: 'buy',
        shares: 0.07,
        price: 3600,
        fee: null,
        currency: 'EUR',
        symbol: 'GC=F',
      },
    ])
    const other = t.withIdentity({ tokenIdentifier: 'https://clerk.test|x' })
    expect(await other.query(api.intake.batchBuys, { batchId })).toEqual([])
  })

  test('ADD BUYS: a drop with rows for another thing is not saved', async () => {
    const { t, me } = await setup()
    const { bpi } = await accountsOf(me)
    const batchId = await emptyBatch(t)
    /* 14 Oct: iShares Physical Gold dropped on Gold's ADD BUYS. */
    await t.run((ctx) =>
      ctx.db.insert('intakes', {
        ownerId: ME,
        batchId,
        accountId: bpi,
        storageIds: [],
        status: 'ready',
        kind: 'trades',
        title: 'iShares',
        files: [{ name: 'fund.png', size: 1, contentType: 'image/png' }],
        trades: [
          {
            name: 'iShares Physical Gold',
            side: 'buy',
            occurredAt: day(5, 2),
            shares: 2,
            price: 36,
            currency: 'EUR',
            preferred: 0,
            candidates: [
              {
                symbol: 'IGLN.L',
                name: 'iShares',
                exchange: 'LSE',
                type: 'ETF',
              },
            ],
          },
        ],
      }),
    )
    await expect(
      me.mutation(api.intake.applyBatch, {
        batchId,
        dayStart: day(10, 3),
        only: ['GC=F'],
      }),
    ).rejects.toThrow(/something else/)
    const trades = await t.run((ctx) => ctx.db.query('trades').collect())
    expect(trades).toEqual([])
    const view = await me.query(api.intake.batch, { batchId })
    expect(view.status).toBe('open')
  })

  test('a missing month is asked, and a quiet one is not', async () => {
    const { t, me } = await setup()
    const { bpi } = await accountsOf(me)
    const batchId = await emptyBatch(t)
    await readFile(t, batchId, {
      name: 'feb.pdf',
      institution: 'Banco BPI',
      accountTail: '4410',
      rows: [row(2, 4, 'A', -1)],
    })
    await readFile(t, batchId, {
      name: 'apr.pdf',
      institution: 'Banco BPI',
      accountTail: '4410',
      rows: [row(4, 4, 'B', -1)],
    })
    const r = await me.query(api.intake.batchReview, { batchId })
    expect(r.asks).toEqual([{ kind: 'hole', accountId: bpi, month: '2026-03' }])
    await me.mutation(api.intake.batchAnswer, {
      batchId,
      answer: { kind: 'quiet', accountId: bpi, month: '2026-03' },
    })
    const again = await me.query(api.intake.batchReview, { batchId })
    expect(again.asks).toEqual([])
  })

  test("balances that don't add up: where, and the row he adds is written with the rest", async () => {
    const { t, me } = await setup()
    const { act } = await accountsOf(me)
    const batchId = await emptyBatch(t)
    await readFile(t, batchId, {
      name: 'a.pdf',
      institution: 'ActivoBank',
      accountTail: '3402',
      rows: [row(9, 2, 'X', -10)],
      balance: { m: 9, d: 3, value: 742.36 },
    })
    await readFile(t, batchId, {
      name: 'b.pdf',
      institution: 'ActivoBank',
      accountTail: '3402',
      rows: [row(9, 5, 'PayPal', -121)],
      balance: { m: 9, d: 10, value: 521.36 },
    })
    const r = await me.query(api.intake.batchReview, { batchId })
    const gap = r.asks.find((x) => x.kind === 'gap')
    expect(gap).toMatchObject({ accountId: act, gap: -100 })
    if (gap?.kind !== 'gap') throw new Error('no gap')
    await me.mutation(api.intake.batchAnswer, {
      batchId,
      answer: {
        kind: 'extra',
        key: gap.key,
        accountId: act,
        occurredAt: gap.to,
        amount: gap.gap,
      },
    })
    expect((await me.query(api.intake.batchReview, { batchId })).asks).toEqual(
      [],
    )
    await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const logs = await t.run((ctx) => ctx.db.query('logs').collect())
    expect(
      logs
        .map((l) => [l.text, l.kind, l.value])
        .filter((x) => x[0] === 'Missing from the file'),
    ).toEqual([['Missing from the file', 'expense', 100]])
  })

  test('a move with one side is asked; outside the app writes it on its own', async () => {
    const { t, me } = await setup()
    const { act } = await accountsOf(me)
    const batchId = await emptyBatch(t)
    const intakeId = await readFile(t, batchId, {
      name: 'a.pdf',
      institution: 'ActivoBank',
      accountTail: '3402',
      rows: [self(row(9, 27, 'TRF. P/O A. CHERNII', 250))],
    })
    const r = await me.query(api.intake.batchReview, { batchId })
    expect(r.asks).toEqual([
      {
        kind: 'oneSide',
        intakeId,
        index: 0,
        accountId: act,
        amount: 250,
        occurredAt: day(9, 27),
        merchant: 'TRF. P/O A. CHERNII',
        likely: null,
      },
    ])
    await me.mutation(api.intake.batchAnswer, {
      batchId,
      answer: { kind: 'move', intakeId, index: 0, otherAccountId: null },
    })
    expect((await me.query(api.intake.batchReview, { batchId })).asks).toEqual(
      [],
    )
    await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const logs = await t.run((ctx) => ctx.db.query('logs').collect())
    expect(logs.map((l) => [l.kind, l.value, l.accountId])).toEqual([
      ['move', 250, act],
    ])
  })

  test('a sell order on a broker cash list is not asked about', async () => {
    const { t, me } = await setup()
    const { act } = await accountsOf(me)
    const batchId = await emptyBatch(t)
    await readFile(t, batchId, {
      name: 'tr.png',
      institution: 'ActivoBank',
      accountTail: '3402',
      rows: [
        {
          ...self(row(12, 4, 'Nebius Group (A)', 163.71)),
          raw: 'Nebius Group (A) 4 Dec • Sell Order',
        },
      ],
    })
    const r = await me.query(api.intake.batchReview, { batchId })
    expect(r.asks).toEqual([])
    await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(12, 5) })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const logs = await t.run((ctx) => ctx.db.query('logs').collect())
    expect(logs.map((l) => [l.kind, l.value, l.accountId])).toEqual([
      ['move', 163.71, act],
    ])
  })

  test('a left-out account keeps waiting; the batch opens again', async () => {
    const { t, me } = await setup()
    const { bpi } = await accountsOf(me)
    const batchId = await emptyBatch(t)
    await readFile(t, batchId, {
      name: 'bpi.pdf',
      institution: 'Banco BPI',
      accountTail: '4410',
      rows: [row(9, 2, 'EDP', -50)],
    })
    await readFile(t, batchId, {
      name: 'act.pdf',
      institution: 'ActivoBank',
      accountTail: '3402',
      rows: [row(9, 2, 'Vodafone', -10)],
    })
    await me.mutation(api.intake.batchAnswer, {
      batchId,
      answer: { kind: 'leaveOut', accountId: bpi, out: true },
    })
    await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) })
    await t.finishAllScheduledFunctions(vi.runAllTimers)
    const logs = await t.run((ctx) => ctx.db.query('logs').collect())
    expect(logs.map((l) => l.text)).toEqual(['Vodafone'])
    const view = await me.query(api.intake.batch, { batchId })
    expect(view.status).toBe('open')
    expect(view.files.map((f) => f.status).sort()).toEqual(['done', 'ready'])
  })

  test('refused: still reading; another owner answering or applying', async () => {
    const { t, me, them } = await setup()
    await accountsOf(me)
    const batchId = await emptyBatch(t)
    await readFile(t, batchId, {
      name: 'a.pdf',
      institution: 'Banco BPI',
      accountTail: '4410',
      rows: [row(9, 2, 'EDP', -50)],
    })
    await t.run((ctx) =>
      ctx.db.insert('intakes', {
        ownerId: ME,
        batchId,
        storageIds: [],
        status: 'reading',
      }),
    )
    await expect(
      me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) }),
    ).rejects.toThrow('Some files are still being read.')
    await expect(
      them.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) }),
    ).rejects.toThrow('No such batch')
    await expect(
      them.mutation(api.intake.batchAnswer, {
        batchId,
        answer: { kind: 'dismiss', key: 'x' },
      }),
    ).rejects.toThrow('No such batch')
  })

  test("a file it cannot place is asked; placing it into another owner's account is refused", async () => {
    const { t, me, them } = await setup()
    const { bpi } = await accountsOf(me)
    const theirs = await them.mutation(api.accounts.create, {
      name: 'Theirs',
      kinds: ['bank'],
      currencies: ['EUR'],
    })
    const batchId = await emptyBatch(t)
    const intakeId = await readFile(t, batchId, {
      name: 'IMG_4412.PNG',
      institution: 'Unknown app',
      rows: [row(9, 2, 'Bnp Toc', -6.7)],
    })
    const r = await me.query(api.intake.batchReview, { batchId })
    expect(r.asks).toMatchObject([{ kind: 'whose', intakeId, rows: 1 }])
    await expect(
      me.mutation(api.intake.batchAnswer, {
        batchId,
        answer: { kind: 'place', intakeIds: [intakeId], accountId: theirs },
      }),
    ).rejects.toThrow()
    await me.mutation(api.intake.batchAnswer, {
      batchId,
      answer: { kind: 'place', intakeIds: [intakeId], accountId: bpi },
    })
    const again = await me.query(api.intake.batchReview, { batchId })
    expect(again.asks).toEqual([])
    expect(again.accounts.map((a) => a.accountId)).toEqual([bpi])
  })
})

describe('around a batch', () => {
  test('more files join an open update; not another owner’s', async () => {
    const { t, me, them } = await setup()
    const first = await me.mutation(api.intake.startBatch, {
      files: [await stored(t, 'feb.pdf')],
    })
    if (!first.ok) throw new Error(first.error)
    const more = await me.mutation(api.intake.startBatch, {
      files: [await stored(t, 'mar.pdf')],
      batchId: first.batchId,
    })
    expect(more).toEqual({ ok: true, batchId: first.batchId })
    const view = await me.query(api.intake.batch, { batchId: first.batchId })
    expect(view.files.map((f) => f.name)).toEqual(['feb.pdf', 'mar.pdf'])
    const theirs = await them.mutation(api.intake.startBatch, {
      files: [await stored(t, 'x.pdf')],
      batchId: first.batchId,
    })
    expect(theirs).toEqual({
      ok: false,
      error: 'That update is closed — start a new one.',
    })
  })

  test("a batch's files stay off Overview's open list; one opens by id, only mine", async () => {
    const { t, me, them } = await setup()
    const started = await me.mutation(api.intake.startBatch, {
      files: [await stored(t, 'a.pdf')],
    })
    if (!started.ok) throw new Error(started.error)
    expect(await me.query(api.intake.open, {})).toEqual([])
    const [file] = (
      await me.query(api.intake.batch, { batchId: started.batchId })
    ).files
    expect(
      (await me.query(api.intake.one, { intakeId: file.intakeId }))?._id,
    ).toBe(file.intakeId)
    expect(
      await them.query(api.intake.one, { intakeId: file.intakeId }),
    ).toBeNull()
  })
})

test('a file that cannot go in fails alone; the rest is written and the batch opens again', async () => {
  const { t, me } = await setup()
  const { bpi, act } = await accountsOf(me)
  const batchId = await emptyBatch(t)
  const usd = await readFile(t, batchId, {
    name: 'bpi-usd.pdf',
    institution: 'Banco BPI',
    accountTail: '4410',
    rows: [row(9, 2, 'EDP', -50)],
  })
  await t.run((ctx) =>
    ctx.db.patch(usd, {
      balance: { currency: 'USD', value: 10, asOf: day(9, 30) },
    }),
  )
  await readFile(t, batchId, {
    name: 'act.pdf',
    institution: 'ActivoBank',
    accountTail: '3402',
    rows: [row(9, 2, 'Vodafone', -10)],
  })
  await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  const logs = await t.run((ctx) => ctx.db.query('logs').collect())
  expect(logs.map((l) => [l.text, l.accountId])).toEqual([['Vodafone', act]])
  const failed = await t.run((ctx) => ctx.db.get(usd))
  expect(failed).toMatchObject({
    status: 'failed',
    error: 'Not applied: BPI does not hold USD.',
  })
  const r = await me.query(api.intake.batchReview, { batchId })
  expect(r.status).toBe('open')
  expect(r.asks).toMatchObject([{ kind: 'failed', intakeId: usd }])
  expect(bpi).toBeDefined()
})

test('a file read by an older reader is read again, not reused', async () => {
  const { t, me } = await setup()
  const first = await stored(t, 'extrato.pdf')
  const a = await me.mutation(api.intake.start, { files: [first] })
  if (!a.ok) throw new Error(a.error)
  await t.mutation(internal.intake.finish, {
    intakeId: a.intakeId,
    kind: 'transactions',
    title: 'ActivoBank',
    transactions: [row(9, 1, 'TRF. P/O ARTEM CHERNII', 100)],
    positions: undefined,
    balance: undefined,
  })
  /* The same bytes again: reused while the reader is the same… */
  const same = await t.run((ctx) =>
    ctx.storage.store(new Blob([`file ${bytes}`], { type: 'application/pdf' })),
  )
  const b = await me.mutation(api.intake.start, {
    files: [{ ...first, storageId: same }],
  })
  if (!b.ok) throw new Error(b.error)
  expect((await t.run((ctx) => ctx.db.get(b.intakeId)))?.status).toBe('ready')
  /* …and read again once the reading came from an older one. */
  await t.run((ctx) => ctx.db.patch(a.intakeId, { reader: 1 }))
  await t.run((ctx) => ctx.db.patch(b.intakeId, { reader: 1 }))
  const again = await t.run((ctx) =>
    ctx.storage.store(new Blob([`file ${bytes}`], { type: 'application/pdf' })),
  )
  const c = await me.mutation(api.intake.start, {
    files: [{ ...first, storageId: again }],
  })
  if (!c.ok) throw new Error(c.error)
  expect((await t.run((ctx) => ctx.db.get(c.intakeId)))?.status).toBe('reading')
})

describe('his first real drop (3 Oct)', () => {
  test('a bank he has not added is its own block, kept with one tap', async () => {
    const { t, me } = await setup()
    await accountsOf(me)
    await t.run(async (ctx) => {
      const all = await ctx.db.query('accounts').collect()
      for (const a of all.filter((x) => x.name === 'BPI'))
        await ctx.db.delete(a._id)
    })
    const batchId = await emptyBatch(t)
    const intakeId = await readFile(t, batchId, {
      name: 'attachment.pdf',
      institution: 'BPI',
      accountTail: '0120',
      rows: [row(8, 25, 'BNP PARIBAS', 2638.36), row(8, 25, 'EDP', -29.11)],
      balance: { m: 9, d: 23, value: 5084.68 },
    })
    const r = await me.query(api.intake.batchReview, { batchId })
    expect(r.asks).toEqual([])
    expect(r.accounts).toMatchObject([
      {
        accountId: null,
        product: { id: 'bpi', name: 'BPI', accountTail: '0120' },
        fresh: 2,
        last: { value: 5084.68 },
      },
    ])
    const bpi = await me.mutation(api.accounts.create, {
      name: 'BPI',
      kinds: ['bank'],
      currencies: ['EUR'],
      product: 'bpi',
      ibanTails: ['0120'],
    })
    await me.mutation(api.intake.batchAnswer, {
      batchId,
      answer: { kind: 'place', intakeIds: [intakeId], accountId: bpi },
    })
    const kept = await me.query(api.intake.batchReview, { batchId })
    expect(kept.accounts.map((a) => [a.accountId, a.product])).toEqual([
      [bpi, null],
    ])
  })

  test('a gap the pending rows explain is not asked; it is said', async () => {
    const { t, me } = await setup()
    const { act } = await accountsOf(me)
    const batchId = await emptyBatch(t)
    await readFile(t, batchId, {
      name: 'extrato.pdf',
      institution: 'ActivoBank',
      accountTail: '3402',
      rows: [row(9, 28, 'Vodafone', -10)],
      balance: { m: 9, d: 30, value: 435.66 },
    })
    await readFile(t, batchId, {
      name: 'IMG_9238.PNG',
      institution: 'ActivoBank',
      accountTail: '3402',
      rows: [
        row(10, 1, 'TRF P/O OLEKSANDR SAKHNO', 100),
        row(10, 1, 'VIAVERDE', -2.25),
        row(10, 2, 'TRF P/O FRIEND', 1000),
        row(10, 2, 'TRF P/ COND', -175),
        { ...row(10, 3, 'Pending', -1205.2), pending: true },
      ],
      balance: { m: 10, d: 3, value: 153.21 },
    })
    const r = await me.query(api.intake.batchReview, { batchId })
    expect(r.asks).toEqual([])
    const block = r.accounts.find((a) => a.accountId === act)
    expect(block).toMatchObject({ gaps: 0, pending: -1205.2, fresh: 5 })
  })

  test("212's two screens go in as one: positions from one, cash from the other", async () => {
    const { t, me } = await setup()
    const t212 = await me.mutation(api.accounts.create, {
      name: 'Trading 212',
      kinds: ['broker'],
      currencies: ['EUR'],
      product: 'trading-212',
    })
    const batchId = await emptyBatch(t)
    const screen = (name: string, extra: Record<string, unknown>) =>
      t.run((ctx) =>
        ctx.db.insert('intakes', {
          ownerId: ME,
          batchId,
          accountId: t212,
          storageIds: [],
          status: 'ready',
          kind: 'holdings',
          title: 'Invest',
          files: [{ name, size: 1, contentType: 'image/png' }],
          ...extra,
        }),
      )
    await screen('IMG_9239.PNG', {
      positions: [
        {
          name: 'iShares Physical Gold',
          shares: 7.36542714,
          valueEur: 526.21,
          changePct: -4.01,
          preferred: 0,
          candidates: [
            {
              symbol: 'IGLN.L',
              name: 'iShares Physical Gold ETC',
              exchange: 'LSE',
              type: 'ETF',
            },
          ],
        },
      ],
      totalEur: 2014.04,
    })
    await screen('IMG_9240.PNG', {
      positions: [],
      cashEur: 12994.22,
      totalEur: 15008.26,
    })
    const r = await me.query(api.intake.batchReview, { batchId })
    expect(r.asks).toEqual([])
    expect(r.accounts[0].holdings).toMatchObject({
      positions: 1,
      investedEur: 526.21,
      cashEur: 12994.22,
      totalEur: 15008.26,
      complete: true,
      /* One of the list's six positions is here: it does not reach the
         total, and is saved once he says so (11 Oct). */
      total: { state: 'differs', bothEur: 13520.43 },
    })
    await me.mutation(api.intake.batchAnswer, {
      batchId,
      answer: { kind: 'sum', key: `total:${t212}`, on: true },
    })
    await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) })
    for (let i = 0; i < 4; i++)
      await t.mutation(internal.intake.applyStep, {
        batchId,
        dayStart: day(10, 3),
        names: [],
      })
    const holdings = await t.run((ctx) => ctx.db.query('holdings').collect())
    expect(holdings.map((h) => [h.accountId, h.shares, h.paidEur])).toEqual([
      [t212, 7.365427, 548.19],
    ])
    const bal = await me.query(api.aggregate.balances, {})
    expect(bal.accounts.find((a) => a.accountId === t212)?.cashEur).toBe(
      12994.22,
    )
    const left = await t.run((ctx) => ctx.db.query('intakes').collect())
    expect(left.map((i) => i.status)).toEqual(['done', 'done'])
  })

  test('a broker screen it cannot complete waits for the check screen', async () => {
    const { t, me } = await setup()
    const t212 = await me.mutation(api.accounts.create, {
      name: 'Trading 212',
      kinds: ['broker'],
      currencies: ['EUR'],
    })
    const batchId = await emptyBatch(t)
    const intakeId = await t.run((ctx) =>
      ctx.db.insert('intakes', {
        ownerId: ME,
        batchId,
        accountId: t212,
        storageIds: [],
        status: 'ready',
        kind: 'holdings',
        title: 'Invest',
        files: [{ name: 'IMG.PNG', size: 1, contentType: 'image/png' }],
        positions: [
          { name: 'Vanguard S&P 500 (Acc)', valueEur: 261.53, candidates: [] },
        ],
      }),
    )
    const r = await me.query(api.intake.batchReview, { batchId })
    expect(r.asks).toEqual([
      {
        kind: 'holdings',
        intakeId,
        name: 'IMG.PNG',
        accountId: t212,
        missing: 1,
        positions: 1,
      },
    ])
  })
})

test("a listing whose price doesn't fit the screen is asked, not filed (212's SHLD, 3 Oct)", async () => {
  const { t, me } = await setup()
  const t212 = await me.mutation(api.accounts.create, {
    name: 'Trading 212',
    kinds: ['broker'],
    currencies: ['EUR'],
  })
  const batchId = await emptyBatch(t)
  const intakeId = await t.run((ctx) =>
    ctx.db.insert('intakes', {
      ownerId: ME,
      batchId,
      accountId: t212,
      storageIds: [],
      status: 'ready',
      kind: 'holdings',
      title: 'Invest',
      files: [{ name: 'IMG_9239.PNG', size: 1, contentType: 'image/png' }],
      positions: [
        {
          name: 'iShares Digital Security (Digital Identity)',
          shares: 21.86787796,
          valueEur: 284.01,
          preferred: -1,
          candidates: [
            {
              symbol: 'SHLD',
              name: 'Global X Defense Tech ETF',
              exchange: 'NYSEArca',
              type: 'ETF',
            },
          ],
        },
      ],
    }),
  )
  const r = await me.query(api.intake.batchReview, { batchId })
  expect(r.asks).toEqual([
    {
      kind: 'holdings',
      intakeId,
      name: 'IMG_9239.PNG',
      accountId: t212,
      missing: 1,
      positions: 1,
    },
  ])
})

test('read again: his account named to the reader; another owner refused; start over throws the drop away', async () => {
  const { t, me, them } = await setup()
  const { act } = await accountsOf(me)
  const started = await me.mutation(api.intake.startBatch, {
    files: [
      await stored(t, 'IMG_9238.PNG', 'image/png'),
      await stored(t, 'b.pdf'),
    ],
  })
  if (!started.ok) throw new Error(started.error)
  const [img, pdf] = (
    await me.query(api.intake.batch, { batchId: started.batchId })
  ).files
  expect(img.image).toBe(true)
  await t.run((ctx) =>
    ctx.db.patch(img.intakeId, { status: 'ready', accountId: act }),
  )
  await expect(
    them.mutation(api.intake.readAgain, { intakeId: img.intakeId }),
  ).rejects.toThrow('No such intake')
  await me.mutation(api.intake.readAgain, { intakeId: img.intakeId })
  const again = await t.run((ctx) => ctx.db.get(img.intakeId))
  expect(again).toMatchObject({ status: 'reading', hint: 'ActivoBank' })
  await expect(
    them.mutation(api.intake.discardBatch, { batchId: started.batchId }),
  ).rejects.toThrow('No such batch')
  await me.mutation(api.intake.discardBatch, { batchId: started.batchId })
  expect(await t.run((ctx) => ctx.db.query('intakes').collect())).toEqual([])
  expect(pdf.image).toBe(false)
  expect(await me.query(api.intake.openBatch, {})).toBeNull()
})

test("BPI's transfer pairs with ActivoBank's side already in the app — by the IBAN's last group (3 Oct)", async () => {
  const { t, me } = await setup()
  const bpi = await me.mutation(api.accounts.create, {
    name: 'BPI',
    kinds: ['bank'],
    currencies: ['EUR'],
    ibanTails: ['0120'],
  })
  const act = await me.mutation(api.accounts.create, {
    name: 'ActivoBank',
    kinds: ['bank'],
    currencies: ['EUR'],
    ibanTails: ['0989'],
  })
  const kept = await t.run((ctx) =>
    ctx.db.insert('logs', {
      ownerId: ME,
      area: 'money',
      kind: 'move',
      value: 300,
      occurredAt: day(8, 27),
      unit: 'eur',
      text: 'Artem Chernii',
      accountId: act,
    }),
  )
  const batchId = await emptyBatch(t)
  await readFile(t, batchId, {
    name: 'attachment.pdf',
    institution: 'BPI',
    accountTail: '0120',
    rows: [
      self(row(8, 27, 'ARTEM CHERNII', -300), 'PT50002300004547874109894'),
      row(8, 25, 'EDP COMERCIAL', -29.11),
    ],
  })
  /* And ActivoBank's +€1,000 on 2 Oct, after BPI's statement ends: it
     cannot be known — but BPI is offered first. */
  const screen = await readFile(t, batchId, {
    name: 'IMG_9238.PNG',
    institution: 'ActivoBank',
    accountTail: '0989',
    rows: [self(row(10, 2, 'TRF. P/O ARTEM CHERNII', 1000))],
  })
  const r = await me.query(api.intake.batchReview, { batchId })
  expect(r.asks.filter((a) => a.kind === 'oneSide')).toMatchObject([
    { kind: 'oneSide', intakeId: screen, accountId: act, likely: bpi },
  ])
  await me.mutation(api.intake.batchAnswer, {
    batchId,
    answer: { kind: 'move', intakeId: screen, index: 0, otherAccountId: bpi },
  })
  expect(r.moves).toEqual([
    {
      fromAccountId: bpi,
      toAccountId: act,
      amount: 300,
      occurredAt: day(8, 27),
      days: 0,
      had: true,
    },
  ])
  await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  const moves = (await t.run((ctx) => ctx.db.query('logs').collect())).filter(
    (l) => l.kind === 'move',
  )
  expect(
    moves.map((l) => [l.accountId, l.value, l.meta?.pairOf ?? null]),
  ).toEqual([
    [act, 300, null],
    [bpi, -300, kept],
    [bpi, -1000, null],
    [act, 1000, expect.anything()],
  ])
})

test("'not from here': BPI's side goes, ActivoBank's +€1,000 stays — from outside (3 Oct)", async () => {
  const { t, me, them } = await setup()
  const { bpi, act } = await accountsOf(me)
  const batchId = await emptyBatch(t)
  const screen = await readFile(t, batchId, {
    name: 'IMG_9238.PNG',
    institution: 'ActivoBank',
    accountTail: '3402',
    rows: [self(row(10, 2, 'TRF. P/O ARTEM CHERNII', 1000))],
  })
  await me.mutation(api.intake.batchAnswer, {
    batchId,
    answer: { kind: 'move', intakeId: screen, index: 0, otherAccountId: bpi },
  })
  await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) })
  await t.finishAllScheduledFunctions(vi.runAllTimers)
  const sheet = await me.query(api.aggregate.accountSheet, { accountId: bpi })
  const side = sheet?.rows.find((r) => r.kind === 'move')
  expect(side).toMatchObject({ sideOf: 'ActivoBank', amount: -1000 })
  if (!side?.sideLogId) throw new Error('no side')
  await expect(
    them.mutation(api.logs.removeSide, { logId: side.sideLogId }),
  ).rejects.toThrow('No such log')
  await me.mutation(api.logs.removeSide, { logId: side.sideLogId })
  const logs = await t.run((ctx) => ctx.db.query('logs').collect())
  expect(
    logs.map((l) => [
      l.accountId,
      l.value,
      l.meta?.otherAccountId ?? null,
      l.meta?.pairOf ?? null,
    ]),
  ).toEqual([[act, 1000, null, null]])
  const actSheet = await me.query(api.aggregate.accountSheet, {
    accountId: act,
  })
  expect(actSheet?.rows[0].sideOf).toBeNull()
})

test("BPI's screenshots (3 Oct): own transfers by his name on other files and ActivoBank's bank code; a renamed row is already had", async () => {
  const { t, me } = await setup()
  const bpi = await me.mutation(api.accounts.create, {
    name: 'BPI',
    kinds: ['bank'],
    currencies: ['EUR'],
    product: 'bpi',
  })
  const act = await me.mutation(api.accounts.create, {
    name: 'ActivoBank',
    kinds: ['bank'],
    currencies: ['EUR'],
    product: 'activo',
  })
  await t.run(async (ctx) => {
    /* His name, as an earlier statement printed it. */
    await ctx.db.insert('intakes', {
      ownerId: ME,
      storageIds: [],
      status: 'done',
      holderName: 'ARTEM CHERNII',
    })
    await ctx.db.insert('logs', {
      ownerId: ME,
      area: 'money',
      kind: 'expense',
      value: 24.95,
      occurredAt: day(9, 1),
      unit: 'eur',
      text: 'Seguro Allianz',
      accountId: bpi,
      meta: { merchant: 'Seguro Allianz', raw: 'SEGURO ALLIANZ MULTI-RISCOS' },
    })
  })
  const intakeId = await t.run((ctx) =>
    ctx.db.insert('intakes', {
      ownerId: ME,
      accountId: bpi,
      storageIds: [],
      status: 'ready',
      kind: 'transactions',
      title: 'BPI',
      transactions: [
        {
          ...row(10, 2, 'SEPA Transfer', -1000),
          raw: 'TRF SEPA+ INST 23 P/ PT50002300004547874109 8894 ARTEM CHERNII',
          counterparty: 'PT50002300004547874109',
        },
        {
          ...row(9, 1, 'Insurance', -24.95),
          raw: 'SEGURO ALLIANZ - MULTI-RISCOS-HABITACAO-CERTIF.: 201120549',
        },
      ],
    }),
  )
  const r = await me.query(api.intake.review, { intakeId })
  expect(
    r?.rows.map((x) => [x.kind, x.otherAccountId, x.duplicateOf !== null]),
  ).toEqual([
    ['move', act, false],
    ['spend', null, true],
  ])
})

test('dedupeMoney: lists first, removes only with apply, only his', async () => {
  const { t, me } = await setup()
  const { act } = await accountsOf(me)
  const theirs = await t.run((ctx) =>
    ctx.db.insert('accounts', {
      ownerId: SOMEONE_ELSE,
      name: 'Theirs',
      kinds: ['bank'],
      currencies: ['EUR'],
      order: 0,
    } as never),
  )
  const log = (
    owner: string,
    accountId: Id<'accounts'>,
    merchant: string,
    raw: string,
  ) =>
    t.run((ctx) =>
      ctx.db.insert('logs', {
        ownerId: owner,
        area: 'money',
        kind: 'expense',
        value: 10,
        occurredAt: day(9, 1),
        unit: 'eur',
        text: merchant,
        accountId,
        meta: { merchant, raw },
      }),
    )
  await log(ME, act, 'Vodafone', 'Vodafone')
  const second = await log(
    ME,
    act,
    'PAG. 919703708 - VODAFONE',
    'PAG. 919703708 - VODAFONE',
  )
  await log(SOMEONE_ELSE, theirs, 'Vodafone', 'Vodafone')
  await log(SOMEONE_ELSE, theirs, 'PAG. VODAFONE', 'PAG. VODAFONE')
  const dry = await t.mutation(internal.migrations.dedupeMoney, {
    ownerId: ME,
    apply: false,
  })
  expect(dry.map((x) => x.id)).toEqual([second])
  expect(await t.run((ctx) => ctx.db.query('logs').collect())).toHaveLength(4)
  await t.mutation(internal.migrations.dedupeMoney, {
    ownerId: ME,
    apply: true,
  })
  const left = await t.run((ctx) => ctx.db.query('logs').collect())
  expect(left.map((l) => [l.ownerId === ME, l.text])).toEqual([
    [true, 'Vodafone'],
    [false, 'Vodafone'],
    [false, 'PAG. VODAFONE'],
  ])
})

test('relist: SHLD moves to SHLD.L — lists first, writes only with apply, only his', async () => {
  const { t, me } = await setup()
  const { act } = await accountsOf(me)
  const setupOwner = (owner: string, accountId: Id<'accounts'>) =>
    t.run(async (ctx) => {
      const instrumentId = await ctx.db.insert('instruments', {
        ownerId: owner,
        symbol: 'SHLD',
        name: 'Global X Defense Tech ETF',
        exchange: 'NYSEArca',
        currency: 'USD',
        type: 'ETF',
      })
      await ctx.db.insert('holdings', {
        ownerId: owner,
        accountId,
        instrumentId,
        shares: 21.867878,
        asOf: day(10, 3),
      })
      return instrumentId
    })
  await setupOwner(ME, act)
  const theirs = await t.run((ctx) =>
    ctx.db.insert('accounts', {
      ownerId: SOMEONE_ELSE,
      name: 'Theirs',
      kinds: ['broker'],
      currencies: ['EUR'],
      order: 0,
    } as never),
  )
  await setupOwner(SOMEONE_ELSE, theirs)
  const to = {
    symbol: 'SHLD.L',
    name: 'iShares Digital Security UCITS ETF USD Dist',
    exchange: 'London',
    type: 'ETF',
  }
  const dry = await t.mutation(internal.migrations.relist, {
    ownerId: ME,
    from: 'SHLD',
    to,
    apply: false,
  })
  expect(dry).toEqual({
    holdings: [{ shares: 21.867878, day: expect.any(String) }],
    trades: 0,
  })
  const held = () =>
    t.run(async (ctx) =>
      Promise.all(
        (await ctx.db.query('holdings').collect()).map(async (h) => [
          h.ownerId === ME,
          (await ctx.db.get(h.instrumentId))?.symbol,
        ]),
      ),
    )
  expect(await held()).toEqual([
    [true, 'SHLD'],
    [false, 'SHLD'],
  ])
  await t.mutation(internal.migrations.relist, {
    ownerId: ME,
    from: 'SHLD',
    to,
    apply: true,
  })
  expect(await held()).toEqual([
    [true, 'SHLD.L'],
    [false, 'SHLD'],
  ])
  // The old listing is gone for him, not for them.
  const left = await t.run((ctx) => ctx.db.query('instruments').collect())
  expect(left.map((i) => [i.ownerId === ME, i.symbol]).sort()).toEqual([
    [false, 'SHLD'],
    [true, 'SHLD.L'],
  ])
})

test("a frozen share is valued as 212's screen shows it, attributed to the screen (LUKOIL, 3 Oct)", async () => {
  const { t, me } = await setup()
  const t212 = await me.mutation(api.accounts.create, {
    name: 'Trading 212',
    kinds: ['broker'],
    currencies: ['EUR'],
  })
  const batchId = await emptyBatch(t)
  await t.run((ctx) =>
    ctx.db.insert('intakes', {
      ownerId: ME,
      batchId,
      accountId: t212,
      storageIds: [],
      status: 'ready',
      kind: 'holdings',
      title: 'Invest',
      files: [{ name: 'IMG_9241.PNG', size: 1, contentType: 'image/png' }],
      positions: [
        {
          name: 'LUKOIL',
          shares: 1.775508,
          valueEur: 11.14,
          changePct: -55.37,
          preferred: 0,
          candidates: [
            {
              symbol: 'LUKOY',
              name: 'LUKOIL',
              exchange: 'Trading 212',
              type: 'UNPRICED',
            },
          ],
        },
      ],
    }),
  )
  const r = await me.query(api.intake.batchReview, { batchId })
  expect(r.asks).toEqual([])
  await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) })
  for (let i = 0; i < 4; i++)
    await t.mutation(internal.intake.applyStep, {
      batchId,
      dayStart: day(10, 3),
      names: [],
    })
  const prices = await t.run((ctx) => ctx.db.query('prices').collect())
  expect(prices.map((p) => [p.currency, p.source])).toEqual([
    ['EUR', 'Trading 212 screen'],
  ])
  const pos = await me.query(api.aggregate.positions, {})
  expect(pos.rows.map((p) => [p.symbol, p.type, p.valueEur])).toEqual([
    ['LUKOY', 'UNPRICED', 11.14],
  ])
  expect(pos.totalEur).toBe(11.14)
})

test('a confirmed file is kept 90 days to open again, only by him, then erased — what was read stays', async () => {
  const { t, me, them } = await setup()
  const t212 = await me.mutation(api.accounts.create, {
    name: 'Trading 212',
    kinds: ['broker'],
    currencies: ['EUR'],
  })
  const batchId = await emptyBatch(t)
  const intakeId = await t.run(async (ctx) => {
    const file = await ctx.storage.store(
      new Blob(['png'], { type: 'image/png' }),
    )
    return ctx.db.insert('intakes', {
      ownerId: ME,
      batchId,
      accountId: t212,
      storageIds: [file],
      status: 'ready',
      kind: 'holdings',
      title: 'Invest',
      files: [{ name: 'IMG_9240.PNG', size: 3, contentType: 'image/png' }],
      positions: [],
      cashEur: 12994.22,
      totalEur: 15008.26,
    })
  })
  await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) })
  for (let i = 0; i < 4; i++)
    await t.mutation(internal.intake.applyStep, {
      batchId,
      dayStart: day(10, 3),
      names: [],
    })
  const done = await t.run((ctx) => ctx.db.get(intakeId))
  expect(done?.status).toBe('done')
  expect(done?.storageIds).toHaveLength(1)
  expect((done?.keptUntil ?? 0) - Date.now()).toBeGreaterThan(89 * 86_400_000)

  const o = await me.query(api.intake.originals, { intakeId })
  expect(o.files).toEqual([
    { name: 'IMG_9240.PNG', contentType: 'image/png', url: expect.any(String) },
  ])
  await expect(them.query(api.intake.originals, { intakeId })).rejects.toThrow()

  // Not due yet: nothing goes.
  expect(await t.mutation(internal.intake.eraseOld, {})).toBe(0)
  await t.run((ctx) => ctx.db.patch(intakeId, { keptUntil: Date.now() - 1000 }))
  expect(await t.mutation(internal.intake.eraseOld, {})).toBe(1)
  const after = await me.query(api.intake.originals, { intakeId })
  expect(after.files.map((f) => f.url)).toEqual([null])
  expect(
    await t.run((ctx) => ctx.db.system.query('_storage').collect()),
  ).toEqual([])
  // Erased once: the next day finds nothing to do.
  expect(await t.mutation(internal.intake.eraseOld, {})).toBe(0)
  const bal = await me.query(api.aggregate.balances, {})
  expect(bal.accounts.find((a) => a.accountId === t212)?.cashEur).toBe(12994.22)
})

test('the same account screenshotted again lands on what it holds, whichever listing the search found (VUAA.L then VUAA.MI, 3 Oct)', async () => {
  const { t, me } = await setup()
  const t212 = await me.mutation(api.accounts.create, {
    name: 'Trading 212',
    kinds: ['broker'],
    currencies: ['EUR'],
  })
  const screen = () =>
    t.run((ctx) =>
      ctx.db.insert('intakes', {
        ownerId: ME,
        accountId: t212,
        storageIds: [],
        status: 'ready',
        kind: 'holdings',
        title: 'Invest',
        files: [{ name: 'IMG.PNG', size: 1, contentType: 'image/png' }],
        positions: [],
      }),
    )
  const look = (symbol: string, shares: number) => ({
    candidate: { symbol, name: 'Vanguard S&P 500', exchange: 'X', type: 'ETF' },
    shares,
  })
  await me.mutation(api.intake.confirmHoldings, {
    intakeId: await screen(),
    accountId: t212,
    asOf: Date.now() - 4 * 3_600_000,
    dayStart: day(10, 3),
    rows: [look('VUAA.L', 1.972174), look('SHLD.L', 21.867878)],
  })
  await me.mutation(api.intake.confirmHoldings, {
    intakeId: await screen(),
    accountId: t212,
    asOf: Date.now(),
    dayStart: day(10, 3),
    rows: [look('VUAA.MI', 1.972174), look('SHLD', 21.867878)],
  })
  const instruments = await t.run((ctx) =>
    ctx.db.query('instruments').collect(),
  )
  expect(instruments.map((i) => i.symbol).sort()).toEqual(['SHLD.L', 'VUAA.L'])
  const pos = await me.query(api.aggregate.positions, {})
  expect(pos.rows.map((r) => [r.symbol, r.shares]).sort()).toEqual([
    ['SHLD.L', 21.867878],
    ['VUAA.L', 1.972174],
  ])
})

test("two scrolls of one 212 list in one update: one position per fund, the later reading's", async () => {
  const { t, me } = await setup()
  const t212 = await me.mutation(api.accounts.create, {
    name: 'Trading 212',
    kinds: ['broker'],
    currencies: ['EUR'],
  })
  const batchId = await emptyBatch(t)
  const gold = (shares: number, valueEur: number) => ({
    name: 'iShares Physical Gold',
    shares,
    valueEur,
    preferred: 0,
    candidates: [
      {
        symbol: 'IGLN.L',
        name: 'iShares Physical Gold ETC',
        exchange: 'LSE',
        type: 'ETF',
      },
    ],
  })
  const screen = (name: string, readAt: number, positions: Array<unknown>) =>
    t.run((ctx) =>
      ctx.db.insert('intakes', {
        ownerId: ME,
        batchId,
        accountId: t212,
        storageIds: [],
        status: 'ready',
        kind: 'holdings',
        title: 'Invest',
        readAt,
        files: [{ name, size: 1, contentType: 'image/png' }],
        positions,
      } as never),
    )
  await screen('IMG_9239.PNG', 1, [gold(7.36542714, 526.21)])
  await screen('IMG_9250.PNG', 2, [
    gold(7.36542714, 526.4),
    {
      name: 'LUKOIL',
      shares: 1.775508,
      valueEur: 11.14,
      preferred: 0,
      candidates: [
        {
          symbol: 'LUKOY',
          name: 'LUKOIL',
          exchange: 'Trading 212',
          type: 'UNPRICED',
        },
      ],
    },
  ])
  const r = await me.query(api.intake.batchReview, { batchId })
  expect(r.accounts[0].holdings).toMatchObject({
    positions: 2,
    investedEur: 537.54,
    complete: true,
  })
  await me.mutation(api.intake.applyBatch, { batchId, dayStart: day(10, 3) })
  for (let i = 0; i < 4; i++)
    await t.mutation(internal.intake.applyStep, {
      batchId,
      dayStart: day(10, 3),
      names: [],
    })
  const left = await t.run((ctx) => ctx.db.query('intakes').collect())
  expect(left.map((i) => i.status)).toEqual(['done', 'done'])
  const pos = await me.query(api.aggregate.positions, {})
  expect(pos.rows.map((p) => p.symbol).sort()).toEqual(['IGLN.L', 'LUKOY'])
})

test("a different issuer on the same root is its own position: Global X's SHLD is not iShares' SHLD.L", async () => {
  const { t, me } = await setup()
  const t212 = await me.mutation(api.accounts.create, {
    name: 'Trading 212',
    kinds: ['broker'],
    currencies: ['EUR'],
  })
  const screen = () =>
    t.run((ctx) =>
      ctx.db.insert('intakes', {
        ownerId: ME,
        accountId: t212,
        storageIds: [],
        status: 'ready',
        kind: 'holdings',
        title: 'Invest',
        files: [{ name: 'IMG.PNG', size: 1, contentType: 'image/png' }],
        positions: [],
      }),
    )
  const at = (symbol: string, name: string) => ({
    candidate: { symbol, name, exchange: 'X', type: 'ETF' },
    shares: 10,
  })
  await me.mutation(api.intake.confirmHoldings, {
    intakeId: await screen(),
    accountId: t212,
    asOf: Date.now() - 3_600_000,
    dayStart: day(10, 3),
    rows: [at('SHLD.L', 'iShares Digital Security UCITS ETF USD Dist')],
  })
  await me.mutation(api.intake.confirmHoldings, {
    intakeId: await screen(),
    accountId: t212,
    asOf: Date.now(),
    dayStart: day(10, 3),
    rows: [
      at('SHLD.L', 'iShares Digital Security UCITS ETF USD Dist'),
      at('SHLD', 'Global X Defense Tech ETF'),
    ],
  })
  const pos = await me.query(api.aggregate.positions, {})
  expect(pos.rows.map((p) => p.symbol).sort()).toEqual(['SHLD', 'SHLD.L'])
})

test('a file whose 90 days ran out long ago (a missed night) is still erased', async () => {
  const { t } = await setup()
  const id = await t.run(async (ctx) => {
    const file = await ctx.storage.store(new Blob(['pdf']))
    return ctx.db.insert('intakes', {
      ownerId: ME,
      storageIds: [file],
      status: 'done',
      files: [{ name: 'old.pdf', size: 3, contentType: 'application/pdf' }],
      keptUntil: Date.now() - 60 * 86_400_000,
    })
  })
  expect(await t.mutation(internal.intake.eraseOld, {})).toBe(1)
  expect((await t.run((ctx) => ctx.db.get(id)))?.storageIds).toEqual([])
})

/* ADD is the one door (10 Oct): a drop on an account, or with his words
   about a screenshot, runs as an update and still carries both. */
test('startBatch: a drop can name its account and carry his words', async () => {
  const t = convexTest(schema, modules)
  const me = t.withIdentity({ tokenIdentifier: 'https://clerk.test|door_me' })
  const other = t.withIdentity({ tokenIdentifier: 'https://clerk.test|door_x' })
  /* Two owners, so the isolation is tested past the guest door. */
  for (const ownerId of [
    'https://clerk.test|door_me',
    'https://clerk.test|door_x',
  ])
    await t.run((ctx) =>
      ctx.db.insert('principles', { ownerId, text: 'P', sortOrder: 0 }),
    )
  const mine = await me.mutation(api.accounts.create, {
    name: 'Mine',
    kinds: ['broker'],
    currencies: ['EUR'],
  })
  const theirs = await other.mutation(api.accounts.create, {
    name: 'Theirs',
    kinds: ['broker'],
    currencies: ['EUR'],
  })
  const file = async () => ({
    storageId: await t.run((ctx) => ctx.storage.store(new Blob(['png']))),
    contentType: 'image/png',
    name: 'screen.png',
    size: 3,
  })

  await expect(
    me.mutation(api.intake.startBatch, {
      files: [await file()],
      accountId: theirs,
    }),
  ).rejects.toThrow()

  const r = await me.mutation(api.intake.startBatch, {
    files: [await file()],
    accountId: mine,
    hint: 'my Trade Republic wealth screen',
  })
  expect(r.ok).toBe(true)
  const intakes = await t.run((ctx) => ctx.db.query('intakes').collect())
  expect(intakes).toHaveLength(1)
  expect(intakes[0].accountId).toBe(mine)
  expect(intakes[0].hint).toBe('my Trade Republic wealth screen')
  expect(intakes[0].batchId).toBeDefined()
})
