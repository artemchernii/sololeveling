import { expect, test } from '@playwright/test'
import { anyApi } from 'convex/server'

import { start, testClient } from './helpers'

const shot = (name: string) => ({ path: `e2e/screens/${name}.png` })

/* DROP (6 Dec, docs/specs/2026-12-06-drop-source.md): each file shows
   whose it is and what it is before it is read. Mock Trade Republic has
   its bank set, so its own CSV fills itself in; a PDF is picked. */

const TR_HEADER =
  '"datetime","date","account_type","category","type","asset_class","name","symbol","shares","price","amount","fee","tax","currency","original_amount","original_currency","fx_rate","description","transaction_id"'

test('a known CSV fills itself in; a PDF is picked; READ only when all have an account', async ({
  page,
}) => {
  await start(page)
  await testClient().mutation(anyApi.e2eUpdate.addBroker, {})
  await page.goto('/finances')
  await page.getByRole('button', { name: 'add', exact: true }).first().click()
  await page.locator('input[type=file]').setInputFiles([
    {
      name: 'Transaction export.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(`${TR_HEADER}\n`),
    },
    {
      name: 'Statement.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4 statement'),
    },
  ])
  const step = page.getByTestId('drop-files')
  await expect(
    page.getByTestId('steps').locator('[aria-current=step]'),
  ).toHaveText('drop')
  const rows = step.getByTestId('drop-file')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0)).toContainText('Trade Republic· ACCOUNT CSV')
  await expect(
    rows.nth(1).getByRole('button', { name: '? PICK' }),
  ).toBeVisible()
  await expect(step.getByText('1 MISSING')).toBeVisible()
  const read = step.getByRole('button', { name: 'read 2' })
  await expect(read).toBeDisabled()
  await page.waitForTimeout(500)
  await page.screenshot(shot('drop-source-missing'))

  await rows.nth(1).getByRole('button', { name: '? PICK' }).click()
  await step
    .getByRole('button', { name: 'Trade Republic', exact: true })
    .click()
  await expect(rows.nth(1)).toContainText('Trade Republic· STATEMENT PDF')
  await expect(step.getByText('1 MISSING')).toBeHidden()
  await expect(read).toBeEnabled()
  await page.screenshot(shot('drop-source-ready'))

  await step.getByRole('button', { name: 'Remove Statement.pdf' }).click()
  await expect(rows).toHaveCount(1)
  await expect(step.getByRole('button', { name: 'read 1' })).toBeEnabled()
  await step.getByRole('button', { name: 'back' }).click()
  await expect(step).toBeHidden()
})
