import { useState } from 'react'
import type { ReactNode } from 'react'
import { useMutation } from 'convex/react'
import { Check, Clock, Eye, EqualNot, Loader2 } from 'lucide-react'

import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { TickerLogo } from '@/components/finances/Logo'
import { Veiled } from '@/components/finances/Veil'
import { DAY, DAY_YEAR, Opt } from '@/components/finances/BulkParts'
import type { Review } from '@/components/finances/BulkParts'
import { sharesWords } from '@/lib/sharesCheck'

type Shares = NonNullable<Review['accounts'][number]['shares']>
type Line = Shares['lines'][number]

/* A trading history against the shares in the account, before apply (11
   Oct, design/treasury-mockup/stocks-check.html): per company, what the
   file's buys and sales add up to beside the shares the last screenshot
   showed. A company that differs is not saved until he says; the rest
   are. Every number is the server's (convex/sharesCheck.ts). */

const TILES = 8
const short = (name: string) =>
  name.replace(/,? (Inc\.?|Corporation|Corp\.?|plc|N\.V\.|SE|AG)$/i, '')
const count = (n: number) =>
  (Math.round(n * 10000) / 10000).toLocaleString('en', {
    maximumFractionDigits: 4,
  })

/** The rows of the companies an apply leaves, and the open questions. */
export function sharesOpen(shares: Shares | null): {
  asked: Array<Line>
  left: Array<Line>
  rows: number
} {
  const differ = (shares?.lines ?? [])
    .filter((l) => !l.same)
    .map((l) => ({ ...l, name: short(l.name) }))
  const left = differ.filter((l) => l.answer !== 'save')
  return {
    asked: differ.filter((l) => l.answer === null),
    left,
    rows: left.reduce((n, l) => n + l.rows, 0),
  }
}

export function SharesCheck({
  shares,
  batchId,
}: {
  shares: Shares
  batchId: Id<'batches'>
}) {
  const answer = useMutation(api.intake.batchAnswer)
  const [busy, setBusy] = useState<number | null>(null)
  const [all, setAll] = useState(false)
  /* "saving…" stays long enough to be read (every press answers), and the
     box keeps its place until then. */
  const say = (l: Line, save: boolean, on = true) => {
    setBusy(l.n)
    void Promise.allSettled([
      answer({
        batchId,
        answer: {
          kind: 'sum',
          key: `${save ? 'shares' : 'noshares'}:${shares.intakeId}:${l.n}`,
          on,
        },
      }),
      new Promise((done) => setTimeout(done, 450)),
    ]).finally(() => setBusy(null))
  }

  if (shares.state !== 'checked')
    return (
      <div
        data-shares={shares.state}
        className="flex flex-wrap items-center gap-2"
      >
        <Eye className="size-3.5 shrink-0 text-lav-400" />
        <Tag>not checked</Tag>
        <Tag quiet>
          {shares.state === 'none'
            ? 'no screenshot'
            : `screenshot of ${DAY_YEAR.format(shares.lookAt ?? 0)}`}
        </Tag>
      </div>
    )

  const day = DAY.format(shares.lookAt ?? 0)
  const differ = shares.lines.filter((l) => !l.same)
  const same = shares.lines.length - differ.length
  const shown = all ? shares.lines : shares.lines.slice(0, TILES)
  const name = (l: Line) => short(l.name)

  /* Badges and numbers (6 Dec, his box marked whole): the file and the
     account side by side, two presses, no sentences. */
  return (
    <div
      data-shares={differ.some((l) => l.answer === null) ? 'asked' : 'same'}
      className="flex flex-col gap-2.5"
    >
      {differ.map((l) =>
        l.answer === null || busy === l.n ? (
          <div
            key={l.n}
            data-testid="shares-differ"
            className="motion-land flex flex-col gap-2 rounded-[14px] bg-state-warn/[0.06] p-3 ring-1 ring-state-warn/30 ring-inset"
          >
            <div className="flex min-w-0 items-center gap-2 text-[14px]">
              <EqualNot className="size-3.5 shrink-0 text-state-warn" />
              <span className="truncate font-medium">{name(l)}</span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:ml-[22px] sm:grid-cols-[1fr_1fr_auto] sm:items-stretch">
              <Box
                label="in the file"
                value={count(l.file)}
                under={`${l.buys} BUY · ${l.sells} SELL`}
              />
              <Box
                label="in the account"
                value={count(l.account)}
                under={day}
              />
              <div className="flex min-h-[30px] items-center gap-1.5 sm:flex-col sm:items-stretch sm:justify-center">
                {busy === l.n ? (
                  <span className="flex items-center gap-2 font-mono text-[10.5px] tracking-[0.12em] text-lav-300 uppercase">
                    <Loader2 className="save-spinner size-3.5" />
                    saving…
                  </span>
                ) : (
                  <>
                    <Opt
                      loud
                      label={`do not save ${name(l)}`}
                      onClick={() => say(l, false)}
                    >
                      <span className="px-1.5 font-mono text-[11px] tracking-[0.12em] uppercase">
                        not saved
                      </span>
                    </Opt>
                    <Opt label={`save ${name(l)}`} onClick={() => say(l, true)}>
                      <span className="px-1.5 font-mono text-[11px] tracking-[0.12em] uppercase">
                        save
                      </span>
                    </Opt>
                  </>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div
            key={l.n}
            role="status"
            className="motion-land flex items-center gap-2.5 rounded-[14px] bg-state-good/[0.06] px-3 py-2.5 text-[13px] text-ink-200 ring-1 ring-state-good/30 ring-inset"
          >
            <Check
              className="motion-pop size-3.5 shrink-0 text-state-good"
              strokeWidth={3}
            />
            <span className="min-w-0 flex-1 truncate">{name(l)}</span>
            <Tag>{l.answer === 'save' ? 'saved' : 'not saved'}</Tag>
            <button
              type="button"
              onClick={() => say(l, l.answer === 'save', false)}
              className="font-mono text-[10.5px] tracking-[0.12em] text-lav-400 uppercase"
            >
              undo
            </button>
          </div>
        ),
      )}

      {same > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <Check
            className="motion-pop size-3.5 shrink-0 text-state-good"
            strokeWidth={3}
          />
          <Tag good>{same} same</Tag>
          <Tag quiet>{day}</Tag>
          {shares.sold > 0 ? <Tag quiet>{shares.sold} sold</Tag> : null}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((l, i) => (
          <div
            key={l.n}
            style={{ animationDelay: `${Math.min(i, 12) * 18}ms` }}
            className={`motion-land flex min-w-0 items-center gap-2 rounded-[10px] px-2.5 py-[7px] ${
              l.same
                ? 'bg-sink/[0.22]'
                : 'bg-state-warn/[0.08] ring-1 ring-state-warn/40 ring-inset'
            }`}
          >
            {l.symbol ? (
              <TickerLogo symbol={l.symbol} name={l.name} size={22} />
            ) : (
              <span className="grid size-[22px] shrink-0 place-items-center rounded-[7px] bg-lav-400/14 font-mono text-[8.5px] text-lav-300">
                {l.name.slice(0, 2).toUpperCase()}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate text-[12.5px] text-foreground">
              {name(l)}
            </span>
            <span
              className={`font-mono text-[11px] whitespace-nowrap ${l.same ? 'text-ink-300' : 'text-state-warn'}`}
            >
              <Veiled>
                {l.same
                  ? count(l.account)
                  : `${sharesWords(l.file)} · ${count(l.account)}`}
              </Veiled>
            </span>
            {l.same ? (
              <Check className="size-3 text-state-good" strokeWidth={3} />
            ) : (
              <EqualNot className="size-3 text-state-warn" />
            )}
          </div>
        ))}
        {shares.lines.length > TILES ? (
          <button
            type="button"
            onClick={() => setAll(!all)}
            className="motion-press rounded-[10px] px-2.5 py-[7px] font-mono text-[10.5px] tracking-[0.08em] text-ink-400 ring-1 ring-lift/[0.08] ring-inset hover:text-foreground"
          >
            {all ? 'fewer' : `${shares.lines.length - TILES} more`}
          </button>
        ) : null}
      </div>

      {shares.after.map((a) => (
        <div
          key={`${a.name}-${a.at}`}
          className="flex flex-wrap items-center gap-2"
        >
          <Clock className="size-3.5 shrink-0 text-lav-400" />
          <Tag quiet>{DAY.format(a.at)}</Tag>
          <Tag>{a.shares < 0 ? 'sell' : 'buy'}</Tag>
          <span className="font-mono text-[12px] text-foreground">
            <Veiled>{count(Math.abs(a.shares))}</Veiled> {a.name}
          </span>
          <Tag good>saved</Tag>
        </div>
      ))}
    </div>
  )
}

function Box({
  label,
  value,
  under,
}: {
  label: string
  value: string
  under: string
}) {
  return (
    <span className="flex min-w-0 flex-col gap-1 rounded-[12px] bg-sink/[0.22] px-3 py-2.5 ring-1 ring-lift/[0.12] ring-inset">
      <span className="truncate font-mono text-[9.5px] tracking-[0.14em] text-ink-500 uppercase">
        {label}
      </span>
      <span className="text-[16px] text-foreground">
        <Veiled>{value}</Veiled>
      </span>
      <span className="font-mono text-[9.5px] tracking-[0.1em] text-ink-500 uppercase">
        {under}
      </span>
    </span>
  )
}

function Tag({
  children,
  good = false,
  quiet = false,
}: {
  children: ReactNode
  good?: boolean
  quiet?: boolean
}) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 font-mono text-[10.5px] tracking-[0.12em] uppercase ring-1 ring-inset ${
        good
          ? 'text-state-good ring-state-good/35'
          : quiet
            ? 'text-ink-400 ring-lift/10'
            : 'text-foreground ring-lift/20'
      }`}
    >
      {children}
    </span>
  )
}
