import { afterAll, beforeAll, expect, it } from 'bun:test'
import { chromium, type Browser } from 'playwright-core'
import { openPage, serveApp } from './harness'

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

it('shows the shell and a running task without horizontal scrolling', async () => {
  const viewport = { width: 1280, height: 688 }
  const { page, errors } = await openPage(browser, new URL('/generate', server.url), viewport)

  await page.getByRole('navigation').waitFor()
  await page.getByRole('region', { name: 'Running tasks' }).waitFor()

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    viewport.width,
  )
  // `main` hides its overflow, which the document width cannot show.
  expect(await page.locator('main').evaluate((main) => main.scrollWidth - main.clientWidth)).toBe(0)
  expect(errors).toEqual([])
}, 60_000)
