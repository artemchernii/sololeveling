# Drop with a source: one reader per bank and file, a check before save

Mockup: `design/treasury-mockup/drop-source.html` (:3950).

## Why

60 fixes to the upload code since September (4 Sep · 39 Oct · 10 Nov · 7
Dec). The cause is one reader for every file: a model guesses each file's
layout, so every new shape takes a path no test covers, and APPLY writes
without comparing its result to the broker. On 6 Dec a Trading 212 drop
doubled every holding, and the repair was by hand.

Artem, 6 Dec: "when drop I need to define which bank it is and what is
the file. So then you apply method related to bank or journey."

## Journey

Once a month, sometimes mid-month after a buy. He exports files from his
banks and brokers, drops them all at once on UPDATE, and wants the app
to match each account without doubles. Today he cannot trust a save
until he has checked every holding by eye.

A step bar on top: `1 DROP · 2 READ · 3 CHECK · 4 SAVED` (his "maybe we
show steps", 7 Dec). Each step opens by itself after the one before.

1. **Drop.** Each file gets a line with its source chip:
   `Trading 212 · HISTORY CSV`. The app sets the chip from the file's
   header (a CSV's first row, a PDF's title text). He changes it with
   one tap, and picks it himself only when it shows `? PICK`. Nothing is
   read until every file has a source.
2. **Read.** Each source and file kind has its own reader:
   - a **code** reader for a CSV we have seen, with a fixed column map
     and no model;
   - a **model** reader only for a PDF, a screenshot or `Other`.
3. **Check.** Before saving, each account is one line: logo, name,
   file, `SAME`. Only a line that differs opens, with two numbers:
   AFTER SAVE · IN THE ACCOUNT (shares) or IN THE FILE (cash). Nothing
   else on screen (7 Dec, his "mega simple … NO SLOP").
   - Every line `SAME` → the account saves.
   - Any line that differs → that account is `NOT SAVED` until he
     presses `SAVE ANYWAY`. The other accounts save.
   - Doubled holdings are caught here, before the write.
4. **Save.** "saving…", then the landed card, as today.

## Part B as built (6 Dec)

The check runs as the save ends, on the rows really written, not on a
guess before: a company whose file matched the account (`SAME` on
CHECK) but whose saved trades then add up to other shares is taken back
— this drop's rows of it only — and SAVED shows `N not saved` with
AFTER SAVE · IN THE ACCOUNT and `NOT SAVED` (`convex/files/doubles.ts`,
`finishBatch`). Cash: the was · out · in · now check before save, as
before.

## Recipes (from his drops on dev, 6 Dec)

| Source         | File          | Reader           | Check                                       |
| -------------- | ------------- | ---------------- | ------------------------------------------- |
| Trading 212    | HISTORY CSV   | code             | shares per company vs account; cash         |
| Revolut        | ACCOUNT CSV   | code             | cash vs the file's last balance             |
| Revolut        | TRADING CSV   | code             | shares per company vs account               |
| Revolut        | CRYPTO CSV    | code             | coins per coin vs account                   |
| Trade Republic | ACCOUNT CSV   | code (`trCsv`)   | cash vs the file's balance                  |
| Trade Republic | STATEMENT PDF | model            | cash and shares vs the statement's own list |
| ActivoBank     | STATEMENT PDF | model            | cash vs the printed balance                 |
| BPI            | STATEMENT PDF | model            | cash vs the printed balance                 |
| any            | SCREENSHOT    | model (holdings) | total vs the printed total (today's check)  |
| Other          | ANY FILE      | model (today's)  | cash vs printed balance where printed       |

A code reader is a pure function in `src/lib/readers/<source>.ts`. It
gets the CSV text and returns rows, with a unit test on an anonymised
copy of his real file.

## What goes away

- The model's layout pick (`withCurrency`, `applyLayout` guesses) for
  the five known CSVs.
- Reused readings and `READER_VERSION` for code readers. A code reader
  is cheap, so a re-drop reads again.

## Scenarios (become tests)

- S1 drop 3 known files → each shows its chip, `3 FOUND`, READ on.
- S2 drop an unknown CSV → `? PICK` pulses, `1 MISSING`, READ counts
  only the found ones; pick Revolut · TRADING CSV → `4 FOUND`.
- S3 change a found chip → it reads with the new recipe.
- S4 Trading 212 history CSV with every trade already saved → one line,
  `SAME`, nothing new written.
- S5 the 6 Dec double: the same history again under a new import → AFTER
  SAVE twice IN THE ACCOUNT → `NOT SAVED`, nothing written for that
  account; the others save.
- S6 `SAVE ANYWAY` on a NOT SAVED account → saves; "saving…" → landed.
- S7 a statement whose cash after save ≠ its printed balance →
  NOT SAVED, both numbers shown.
- States: empty drop, one file, many (12), a failed read, a slow read,
  phone width, dark.

## Data

Every number is a log or trade sum (source 1) or the latest state
(source 2) for NOW and AFTER SAVE, worked out on the review and never
stored. IN THE ACCOUNT / IN THE FILE are what the file or the broker
prints (source 4, attributed to the file).

## Slices (one PR each)

1. Chip and picker on drop, plus the check before save for every
   account (step 3). Readers unchanged. This alone stops a doubled save.
2. Code readers for Trading 212 and Revolut (history, account, crypto)
   on anonymised copies of his files.
3. Trade Republic CSV moved under the same recipe; the model's
   CSV-layout path removed for known sources.

## Questions

- Picker per file or one per drop? → **per file** (he drops three banks
  at once).
- Show the chip on the `+` single drop too? → **yes**, the same line.
- AFTER SAVE where IN THE ACCOUNT is unknown (no screenshot of
  holdings)? → compare with the file's own list when it has one, else
  show `MISSING` for IN THE ACCOUNT and save.
