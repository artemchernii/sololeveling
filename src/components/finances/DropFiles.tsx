import { useEffect, useState } from 'react'
import { useQuery } from 'convex-helpers/react/cache/hooks'
import { ChevronDown, Loader2, X } from 'lucide-react'

import { api } from '../../../convex/_generated/api'
import type { Doc, Id } from '../../../convex/_generated/dataModel'
import { PILL_LOUD, PILL_QUIET } from '@/components/finances/bits'
import { AccountLogo } from '@/components/finances/Logo'
import { OTHER, firstChoice, kindsFor, shapeOf } from '@/lib/dropSource'
import type { Choice, Shape } from '@/lib/dropSource'

/* DROP, the first step (6 Dec, "go" on design/treasury-mockup/
   drop-source.html; spec docs/specs/2026-12-06-drop-source.md). Each file
   shows whose it is and what it is before anything is read. A known CSV
   fills itself in from its first row; anything else is `? PICK`, and
   READ stays off until every file has an account. */

export type DropPick = { accountId?: Id<'accounts'>; hint?: string }

type Row = { file: File; shape: Shape; choice: Choice }

const CAPS =
  'font-mono text-[10.5px] tracking-[0.12em] uppercase whitespace-nowrap'

export function DropFiles({
  files,
  forAccount,
  busy,
  sent,
  onBack,
  onRead,
}: {
  files: ReadonlyArray<File>
  forAccount?: Id<'accounts'>
  busy: boolean
  sent: { done: number; of: number } | null
  onBack: () => void
  onRead: (picks: Array<DropPick>, files: Array<File>) => void
}) {
  const all = useQuery(api.accounts.list, {})
  const accounts = (all ?? []).filter((a) => !a.kinds.includes('cash'))
  const [rows, setRows] = useState<Array<Row> | null>(null)
  const [open, setOpen] = useState<number | null>(null)

  /* The first row of each CSV, read in the browser, says whose it is. */
  useEffect(() => {
    if (all === undefined) return
    let live = true
    const list = all
      .filter((a) => !a.kinds.includes('cash'))
      .map((a) => ({ id: a._id, institution: a.institution }))
    void Promise.all(
      files.map(async (file) => {
        const shape = shapeOf(file.type, file.name)
        const head = shape === 'csv' ? await file.slice(0, 2048).text() : ''
        return {
          file,
          shape,
          choice: firstChoice({ shape, head }, list, forAccount),
        }
      }),
    ).then((r) => {
      if (live) setRows(r)
    })
    return () => {
      live = false
    }
  }, [all, files, forAccount])

  if (rows === null) return <div className="min-h-[120px]" />
  const byId = new Map(accounts.map((a) => [a._id as string, a]))
  const missing = rows.filter((r) => r.choice.accountId === null).length
  const set = (i: number, choice: Choice) =>
    setRows((was) => was && was.map((r, j) => (j === i ? { ...r, choice } : r)))

  return (
    <div
      className="motion-arrive flex w-full flex-col gap-3"
      data-testid="drop-files"
    >
      <div className="flex flex-col gap-2">
        {rows.map((r, i) => {
          const a = r.choice.accountId
            ? byId.get(r.choice.accountId)
            : undefined
          const other = r.choice.accountId === OTHER
          return (
            <div
              key={`${r.file.name}-${i}`}
              data-testid="drop-file"
              className={`motion-land flex min-w-0 flex-wrap items-center gap-3 rounded-[14px] bg-lift/[0.035] px-3 py-2.5 ring-1 ring-inset sm:flex-nowrap ${
                a || other
                  ? open === i
                    ? 'ring-lav-400/40'
                    : 'ring-lift/8'
                  : 'animate-pulse ring-state-warn/50'
              }`}
              style={{ animationDelay: `${i * 60}ms` }}
            >
              {a ? (
                <AccountLogo name={a.name} domain={a.domain} size={30} />
              ) : (
                <span
                  className={`grid size-[30px] shrink-0 place-items-center rounded-[10px] font-mono ${other ? 'bg-lift/[0.06] text-ink-300' : 'bg-state-warn/15 text-state-warn'}`}
                >
                  ?
                </span>
              )}
              <span className="min-w-0 flex-1 truncate text-[13px] text-ink-200">
                {r.file.name}
              </span>
              <button
                type="button"
                disabled={busy || forAccount !== undefined}
                onClick={() => setOpen(open === i ? null : i)}
                className={`${CAPS} motion-press ml-[42px] inline-flex items-center gap-2 rounded-full py-1 pr-3 ring-1 ring-inset sm:ml-0 ${
                  a || other
                    ? 'pl-1 text-ink-200 ring-lift/12 hover:ring-lav-400/45'
                    : 'pl-3 text-state-warn ring-state-warn/45'
                }`}
              >
                {a ? (
                  <>
                    <AccountLogo name={a.name} domain={a.domain} size={22} />
                    {a.name}
                    <span className="text-ink-400">· {r.choice.kind}</span>
                  </>
                ) : other ? (
                  <span className="pl-2">
                    Other{' '}
                    <span className="text-ink-400">· {r.choice.kind}</span>
                  </span>
                ) : (
                  '? PICK'
                )}
                <ChevronDown className="size-3 opacity-70" />
              </button>
              <button
                type="button"
                aria-label={`Remove ${r.file.name}`}
                disabled={busy}
                onClick={() => {
                  setOpen(null)
                  if (rows.length === 1) onBack()
                  else setRows(rows.filter((_, j) => j !== i))
                }}
                className="motion-press grid size-7 shrink-0 place-items-center rounded-full text-ink-500 ring-1 ring-lift/10 ring-inset hover:text-state-danger hover:ring-state-danger/40"
              >
                <X className="size-3.5" />
              </button>
            </div>
          )
        })}
      </div>

      {open !== null && rows[open] ? (
        <Picker
          row={rows[open]}
          accounts={accounts}
          onPick={(choice, done) => {
            set(open, choice)
            if (done) setOpen(null)
          }}
        />
      ) : null}

      <div className="flex flex-wrap items-center gap-2 border-t border-lav-400/15 pt-3">
        {missing > 0 ? (
          <span
            className={`${CAPS} rounded-full bg-state-warn/12 px-2 py-0.5 text-state-warn`}
          >
            {missing} MISSING
          </span>
        ) : null}
        <span className="flex-1" />
        <button
          type="button"
          onClick={onBack}
          disabled={busy}
          className={`${PILL_QUIET} px-4 py-2`}
        >
          back
        </button>
        <button
          type="button"
          disabled={busy || missing > 0}
          onClick={() =>
            onRead(
              rows.map((r) => {
                const a = byId.get(r.choice.accountId ?? '')
                return r.choice.accountId === OTHER || !a
                  ? {}
                  : { accountId: a._id, hint: `${a.name} · ${r.choice.kind}` }
              }),
              rows.map((r) => r.file),
            )
          }
          className={`${PILL_LOUD} px-5 py-2 disabled:opacity-35`}
        >
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {sent ? `${sent.done} of ${sent.of}` : `read ${rows.length}`}
        </button>
      </div>
    </div>
  )
}

/* The accounts, then — only where a file can be more than one thing —
   what it is. */
function Picker({
  row,
  accounts,
  onPick,
}: {
  row: Row
  accounts: ReadonlyArray<Doc<'accounts'>>
  onPick: (choice: Choice, done: boolean) => void
}) {
  const chosen = accounts.find((a) => a._id === row.choice.accountId)
  const kinds = kindsFor(row.shape, chosen?.institution)
  return (
    <div className="motion-land flex flex-col gap-3 rounded-[16px] bg-lift/[0.03] p-3.5 ring-1 ring-lav-400/30 ring-inset">
      <span className={`${CAPS} text-ink-500`}>bank</span>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2">
        {accounts.map((a) => {
          const on = a._id === row.choice.accountId
          return (
            <button
              key={a._id}
              type="button"
              onClick={() => {
                const k = kindsFor(row.shape, a.institution)
                const kind = k.includes(row.choice.kind)
                  ? row.choice.kind
                  : (k[0] ?? 'CSV')
                onPick({ accountId: a._id, kind }, k.length < 2)
              }}
              className={`motion-press flex items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left text-[13px] ring-1 ring-inset ${
                on
                  ? 'bg-lav-400/12 text-foreground ring-lav-400/60'
                  : 'bg-lift/[0.03] text-ink-200 ring-lift/9 hover:ring-lav-400/40'
              }`}
            >
              <AccountLogo name={a.name} domain={a.domain} size={22} />
              <span className="truncate">{a.name}</span>
            </button>
          )
        })}
        <button
          type="button"
          onClick={() =>
            onPick(
              {
                accountId: OTHER,
                kind: kindsFor(row.shape, undefined)[0] ?? 'CSV',
              },
              true,
            )
          }
          className={`motion-press flex items-center gap-2.5 rounded-[12px] px-2.5 py-2 text-left text-[13px] ring-1 ring-inset ${
            row.choice.accountId === OTHER
              ? 'bg-lav-400/12 text-foreground ring-lav-400/60'
              : 'bg-lift/[0.03] text-ink-200 ring-lift/9 hover:ring-lav-400/40'
          }`}
        >
          <span
            aria-hidden
            className="grid size-[22px] place-items-center rounded-[7px] bg-lift/[0.06] font-mono text-[11px] text-ink-300"
          >
            ?
          </span>
          Other
        </button>
      </div>
      {chosen && kinds.length > 1 ? (
        <>
          <span className={`${CAPS} text-ink-500`}>file</span>
          <div className="flex flex-wrap gap-1.5">
            {kinds.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => onPick({ accountId: chosen._id, kind: k }, true)}
                className={`${CAPS} motion-press rounded-full px-3 py-2 ring-1 ring-inset ${
                  k === row.choice.kind
                    ? 'bg-lav-400/16 text-foreground ring-lav-400/55'
                    : 'text-ink-300 ring-lift/12'
                }`}
              >
                {k}
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  )
}
