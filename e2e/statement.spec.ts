import { expect, test } from '@playwright/test'

import { activoCsv, revolutCsv, start, readDrop } from './helpers'

/* What broke on 5 Oct, pressed the way he presses it — on mock data. */

const shot = (name: string) => ({ path: `e2e/screens/${name}.png` })

test('check-in names what is old', async ({ page }) => {
  await start(page)
  await page.goto('/finances')
  await page.getByTestId('check-in').click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByText('Revolut')).toBeVisible()
  /* Two pockets: the words name the old one. */
  await expect(sheet.getByText(/EUR balance from/)).toBeVisible()
  await page.screenshot(shot('check-in'))
})

test('a Revolut CSV: read, checked, added — and it lands', async ({ page }) => {
  const days = await start(page)
  await page.goto('/finances')
  await page.getByTestId('check-in').click()
  await page
    .getByRole('dialog')
    .locator('div', { hasText: /^Revolut/ })
    .getByRole('button', { name: 'update' })
    .first()
    .click()
  await page.locator('input[type=file]').setInputFiles({
    name: 'account-statement.csv',
    mimeType: 'text/csv',
    buffer: revolutCsv(days),
  })
  await readDrop(page)

  /* The window ADD opens, named for the account (11 Oct): one line an
     account, what is new against what was already added. */
  const sheet = page.getByRole('dialog', { name: 'update · Revolut' })
  await expect(sheet.getByText('2 new', { exact: true })).toBeVisible()
  await expect(sheet.getByText('3 already added')).toBeVisible()
  await page.waitForTimeout(700)
  await page.screenshot({ ...shot('check-it'), fullPage: true })

  await sheet.getByRole('button', { name: /apply 1 account/ }).click()
  await expect(sheet.getByText('saving…')).toBeVisible()
  /* One line an account: is Revolut right now? */
  await expect(sheet.getByText('Revolut is up to date')).toBeVisible()
  await expect(sheet.getByText('€1,108.04 · $40')).toBeVisible()
  await expect(sheet.getByText('2 movements added')).toBeVisible()
  await expect(sheet.getByText('Pingo Doce')).toHaveCount(0)
  /* Once everything has arrived. */
  await page.waitForTimeout(1500)
  await page.screenshot(shot('landed'))
  await sheet.getByRole('button', { name: 'done' }).click()

  /* The check-in is back with what is still old — Revolut, EUR and USD,
     is not in it. */
  const list = page.getByRole('dialog', { name: 'outdated balances' })
  await expect(list.getByText('ActivoBank')).toBeVisible()
  await expect(list.getByText('Revolut')).toHaveCount(0)
})

test('"still the same": saving, saved, up to date, closed', async ({
  page,
}) => {
  await start(page)
  await page.goto('/finances')
  await page.getByTestId('check-in').click()
  await page
    .getByRole('dialog')
    .locator('div', { hasText: /^Cash/ })
    .getByRole('button', { name: 'update' })
    .first()
    .click()
  const sheet = page.getByRole('dialog')
  const same = sheet.getByRole('button', { name: /still the same/ })
  await expect(same).toHaveCount(1)
  await same.click()
  await expect(sheet.getByText('Cash is up to date')).toBeVisible()
  await page.screenshot(shot('still-the-same'))
  /* It closes by itself, and the check-in is back without Cash. */
  const list = page.getByRole('dialog', { name: 'outdated balances' })
  await expect(list.getByText('Revolut')).toBeVisible({ timeout: 5_000 })
  await expect(list.getByText('Cash')).toHaveCount(0)
})

test('a bulk upload lands one line an account', async ({ page }) => {
  const days = await start(page)
  await page.goto('/finances')
  await page.getByRole('button', { name: 'add', exact: true }).first().click()
  await page.locator('input[type=file]').setInputFiles([
    {
      name: 'revolut.csv',
      mimeType: 'text/csv',
      buffer: revolutCsv(days),
    },
    {
      name: 'activobank.csv',
      mimeType: 'text/csv',
      buffer: activoCsv(days),
    },
  ])
  await readDrop(page)
  const sheet = page.getByRole('dialog')
  await sheet.getByRole('button', { name: /apply 2 accounts/ }).click()
  await expect(sheet.getByText('2 accounts up to date')).toBeVisible()
  await expect(sheet.getByText('Revolut', { exact: true })).toBeVisible()
  await expect(sheet.getByText('ActivoBank', { exact: true })).toBeVisible()
  await expect(sheet.getByText('2 movements added')).toHaveCount(2)
  await page.waitForTimeout(1500)
  await page.screenshot(shot('bulk-landed'))
})
