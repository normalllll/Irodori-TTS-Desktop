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

it('keeps a running task in the status bar without horizontal scrolling', async () => {
  const { page, errors } = await openApp(browser, new URL('/generate', server.url), SIZES.laptop)

  const bar = page.getByRole('region', { name: 'Status' })
  await bar.getByText(/\d+ \/ 400 steps/).waitFor()
  expect((await bar.boundingBox())!.height).toBe(34)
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
      const bar = page.getByRole('region', { name: language === 'en' ? 'Status' : '状态栏' })
      await bar.getByText(/loss/).waitFor()
      await expectNothingCut(page, 'section:has(> span)')
      for (const button of await bar.getByRole('button').all()) await expectInView(page, button)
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

it('opens the page of a training from the status bar', async () => {
  const { page, errors } = await openApp(browser, new URL('/settings', server.url), SIZES.laptop)
  const bar = page.getByRole('region', { name: 'Status' })
  await bar.getByRole('button', { name: 'View' }).click()
  await page.waitForURL(/\/models/)
  expect(errors).toEqual([])
}, 60_000)

it('stops a download from the status bar and is ready again', async () => {
  const url = new URL('/settings?scenario=downloading', server.url)
  const { page, errors } = await openApp(browser, url, SIZES.laptop)
  const bar = page.getByRole('region', { name: 'Status' })
  // The idle scenario takes the simulated training out again within its first ticks.
  await settle(page)
  await bar.getByText('Download models').waitFor()
  await bar.getByRole('button', { name: 'Stop', exact: true }).waitFor()

  await bar.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Force stop' }).waitFor()
  await page.keyboard.press('Escape')
  await bar.getByRole('button', { name: 'View' }).click()
  await page.waitForURL(/\/start/)

  await bar.getByRole('button', { name: 'Stop', exact: true }).click()
  await bar.getByText('Ready', { exact: true }).waitFor()
  expect(errors).toEqual([])
}, 60_000)
