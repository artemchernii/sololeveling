/* Which account a dropped file is for, and what file it is (6 Dec, his
   "when drop I need to define which bank it is and what is the file").
   A CSV says it by its first row; a PDF or a screenshot is picked once
   by him. Spec: docs/specs/2026-12-06-drop-source.md. */

export type FileKind =
  | 'HISTORY CSV'
  | 'ACCOUNT CSV'
  | 'TRADING CSV'
  | 'CRYPTO CSV'
  | 'CSV'
  | 'STATEMENT PDF'
  | 'SCREENSHOT'

/* The CSVs seen from his banks, by the start of their first row. */
const HEADERS: ReadonlyArray<[RegExp, string, FileKind]> = [
  [/^action,time \(utc\),isin,ticker/, 'trading-212', 'HISTORY CSV'],
  [/^type,product,started date,completed date/, 'revolut', 'ACCOUNT CSV'],
  [/^date,ticker,type,quantity,price per share/, 'revolut', 'TRADING CSV'],
  [/^symbol,type,quantity,price,value,fees,date/, 'revolut', 'CRYPTO CSV'],
  [/^"?datetime"?,"?date"?,"?account_type"?/, 'trade-republic', 'ACCOUNT CSV'],
]

/* The CSVs each bank gives, for the picker. */
const CSV_KINDS: Record<string, ReadonlyArray<FileKind>> = {
  'trading-212': ['HISTORY CSV'],
  revolut: ['ACCOUNT CSV', 'TRADING CSV', 'CRYPTO CSV'],
  'trade-republic': ['ACCOUNT CSV'],
}

export type Shape = 'csv' | 'pdf' | 'image'

export function shapeOf(type: string, name: string): Shape {
  const n = name.toLowerCase()
  if (type.startsWith('image/')) return 'image'
  if (type === 'application/pdf' || n.endsWith('.pdf')) return 'pdf'
  return 'csv'
}

/** What the first row of a CSV says: whose export and what kind. */
export function fromHeader(
  head: string,
): { institution: string; kind: FileKind } | null {
  const first = (head.split(/\r?\n/)[0] ?? '')
    .replace(/^\ufeff/, '')
    .trim()
    .toLowerCase()
  for (const [re, institution, kind] of HEADERS)
    if (re.test(first)) return { institution, kind }
  return null
}

/** The kinds a file of this shape can be for an account's bank. */
export function kindsFor(
  shape: Shape,
  institution: string | undefined,
): ReadonlyArray<FileKind> {
  if (shape === 'pdf') return ['STATEMENT PDF']
  if (shape === 'image') return ['SCREENSHOT']
  return (institution && CSV_KINDS[institution]) || ['CSV']
}

export type DropAccount = { id: string; institution?: string }

/* `OTHER`: no account of his — the file names its bank, and its first
   read makes the account, as before (day one, a new bank). */
export const OTHER = 'other'

export type Choice = { accountId: string | null; kind: FileKind }

/** The account and kind a file starts with: the account the drop was
    made on, else the one account of the bank its header names. */
export function firstChoice(
  file: { shape: Shape; head: string },
  accounts: ReadonlyArray<DropAccount>,
  forAccount?: string,
): Choice {
  const found = file.shape === 'csv' ? fromHeader(file.head) : null
  const fixed = forAccount
    ? accounts.find((a) => a.id === forAccount)
    : undefined
  const mine = found
    ? accounts.filter((a) => a.institution === found.institution)
    : []
  const account = fixed ?? (mine.length === 1 ? mine[0] : undefined)
  const kinds = kindsFor(file.shape, account?.institution ?? found?.institution)
  const kind =
    found && kinds.includes(found.kind) ? found.kind : (kinds[0] ?? 'CSV')
  /* Nothing to pick from, or a known export of a bank he has no account
     at: the file makes its account. */
  const none = accounts.length === 0 || (found !== null && mine.length === 0)
  return { accountId: account?.id ?? (none ? OTHER : null), kind }
}
