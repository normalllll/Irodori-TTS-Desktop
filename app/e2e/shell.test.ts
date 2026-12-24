import { afterAll, beforeAll, expect, it } from 'bun:test'
import { chromium, type Browser } from 'playwright-core'
import { serveApp } from './harness'
import {
  expectClearOfTitleStrip,
  expectInView,
  expectNothingCut,
  openApp,
  output,
  settle,
  SIZES,
} from './shellPage'

let server: ReturnType<typeof serveApp>
let browser: Browser

beforeAll(async () => {
  server = serveApp()
  // The Edge that is installed with Windows, so no browser has to be downloaded.
  browser = await chromium.launch({ channel: 'msedge' })
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await server?.stop(true)
})

it('keeps a running task in the title bar without horizontal scrolling', async () => {
  const { page, errors } = await openApp(browser, new URL('/generate', server.url), SIZES.laptop)

  const status = page.getByRole('region', { name: 'Status' })
  await status.getByText(/\d+ \/ 400 steps/).waitFor()
  const box = (await status.boundingBox())!
  expect(box.y).toBeGreaterThanOrEqual(0)
  expect(box.y + box.height).toBeLessThanOrEqual(52)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    SIZES.laptop.width,
  )
  // `main` hides its overflow, which the document width cannot show.
  expect(await page.locator('main').evaluate((main) => main.scrollWidth - main.clientWidth)).toBe(0)
  expect(errors).toEqual([])
}, 60_000)

for (const [name, viewport] of [
  ['1280x688', SIZES.laptop],
  ['1024x640', SIZES.minimum],
] as const) {
  it(`shows every control of a running task at ${name}`, async () => {
    for (const language of ['en', 'zh-CN'] as const) {
      const theme = language === 'en' ? 'light' : 'dark'
      const url = new URL('/settings', server.url)
      const { page, errors } = await openApp(browser, url, viewport, { language, theme })
      const status = page.getByRole('region', {
        name: language === 'en' ? 'Status' : '状态',
        exact: true,
      })
      await status.getByText(/loss/).waitFor()
      await expectNothingCut(page, '[data-tauri-drag-region="deep"]')
      await expectInView(page, status.getByRole('button'))
      await status.getByRole('button').click()
      const details = page.getByRole('dialog')
      await details.getByText(/loss/).waitFor()
      await expectNothingCut(page, '[role="dialog"]')
      for (const button of await details.getByRole('button').all()) await expectInView(page, button)
      await page.screenshot({ path: output(`status-task-${language}-${theme}-${name}.png`) })
      expect(errors).toEqual([])
      await page.close()
    }
  }, 60_000)
}

it('starts every page below the title strip', async () => {
  const paths = [
    '/start',
    '/generate',
    '/models?model=project:p-yui&step=recordings',
    '/models?model=project:p-mio&step=preprocess',
    '/models?model=project:p-haru&step=training',
    '/settings',
  ]
  for (const viewport of Object.values(SIZES)) {
    for (const path of paths) {
      const { page, errors } = await openApp(browser, new URL(path, server.url), viewport)
      await page.locator('main h1, main h2').first().waitFor()
      await page.waitForTimeout(300)
      await expectClearOfTitleStrip(page)
      expect(errors).toEqual([])
      await page.close()
    }
  }
}, 120_000)

it('opens the page of a training from the status in the title bar', async () => {
  const { page, errors } = await openApp(browser, new URL('/settings', server.url), SIZES.laptop)
  await page.getByRole('region', { name: 'Status' }).getByRole('button').click()
  await page.getByRole('dialog').getByRole('button', { name: 'View' }).click()
  await page.waitForURL(/\/models/)
  expect(errors).toEqual([])
}, 60_000)

it('stops a download from the status in the title bar and is ready again', async () => {
  const url = new URL('/settings?scenario=downloading', server.url)
  const { page, errors } = await openApp(browser, url, SIZES.laptop)
  const status = page.getByRole('region', { name: 'Status' })
  // The idle scenario takes the simulated training out again within its first ticks.
  await settle(page)
  await status.getByText('Download models').waitFor()
  const details = page.getByRole('dialog')
  await status.getByRole('button').click()
  await details.getByRole('button', { name: 'Stop', exact: true }).waitFor()

  await details.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Force stop' }).waitFor()
  await page.keyboard.press('Escape')
  if (!(await details.isVisible())) await status.getByRole('button').click()
  await details.getByRole('button', { name: 'View' }).click()
  await page.waitForURL(/\/start/)

  await status.getByRole('button').click()
  await details.getByRole('button', { name: 'Stop', exact: true }).click()
  await status.getByText('Ready', { exact: true }).waitFor()
  expect(errors).toEqual([])
}, 60_000)

it('looks again at which LoRA models can be used when a download has ended', async () => {
  const url = new URL('/generate?scenario=downloading', server.url)
  const { page, errors } = await openApp(browser, url, SIZES.laptop)
  const status = page.getByRole('region', { name: 'Status' })
  await settle(page)
  await status.getByText('Download models').waitFor()

  const reloaded = page.waitForResponse((response) => response.url().endsWith('/v1/lora-models'))
  await status.getByRole('button').click()
  await page.getByRole('dialog').getByRole('button', { name: 'Stop', exact: true }).click()
  await status.getByText('Ready', { exact: true }).waitFor()
  await reloaded
  expect(errors).toEqual([])
}, 60_000)
