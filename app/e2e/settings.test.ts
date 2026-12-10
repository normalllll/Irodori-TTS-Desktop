import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chromium, type Browser } from 'playwright-core'
import { serveApp } from './harness'
import {
  expectInView,
  expectNothingCut,
  openApp,
  output,
  settle,
  SIZES,
  type Look,
} from './shellPage'

let server: ReturnType<typeof serveApp>
let browser: Browser

beforeAll(async () => {
  server = serveApp()
  browser = await chromium.launch({ channel: 'msedge' })
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await server?.stop(true)
})

const open = (scenario: string, viewport = SIZES.laptop, look: Look = {}) =>
  openApp(browser, new URL(`/settings?scenario=${scenario}`, server.url), viewport, look)

describe('settings page', () => {
  it('applies the appearance at once', async () => {
    const { page, errors } = await open('missing')
    await page.getByRole('radio', { name: 'Dark' }).click()
    expect(await page.locator('html').getAttribute('data-theme')).toBe('dark')
    await page.getByRole('switch', { name: 'Reduce motion' }).waitFor()
    await page.getByRole('switch', { name: 'Local API' }).click()
    await page.getByText('http://127.0.0.1:7863').waitFor()
    expect(errors).toEqual([])
  }, 60_000)

  it('reads a task log, exports diagnostics and cleans storage', async () => {
    const { page, errors } = await open('failed')
    await page.getByRole('button', { name: 'View log' }).click()
    await page
      .getByRole('dialog')
      .getByText('queued', { exact: false })
      .or(page.getByRole('dialog').getByText('CUDA out of memory', { exact: false }))
      .first()
      .waitFor()
    await page.getByRole('button', { name: 'Close' }).click()

    await page.getByRole('button', { name: 'Export', exact: true }).click()
    await page.getByText('Saved to C:\\Mock\\export.zip').waitFor()

    await page.getByRole('button', { name: /^Clean up Temporary files/ }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Clean up' }).click()
    await page.getByRole('button', { name: /^Clean up Temporary files/ }).waitFor({
      state: 'detached',
    })
    expect(errors).toEqual([])
  }, 60_000)

  it('opens the start page to download missing models', async () => {
    const { page, errors } = await open('missing')
    await settle(page)
    await page.getByRole('button', { name: 'Download models' }).click()
    await page.waitForURL(/\/start/)
    await page.getByRole('heading', { name: 'Downloading' }).waitFor()
    expect(errors).toEqual([])
  }, 60_000)

  for (const scenario of ['missing', 'long']) {
    for (const [name, viewport] of [
      ['1280x688', SIZES.laptop],
      ['1024x640', SIZES.minimum],
      ['1440x900', SIZES.design],
    ] as const) {
      it(`fits ${name} in the ${scenario} state`, async () => {
        for (const language of ['en', 'zh-CN'] as const) {
          const theme = language === 'en' ? 'light' : 'dark'
          const { page, errors } = await open(scenario, viewport, { language, theme })
          await page.locator('dl').waitFor()
          await settle(page)
          await expectNothingCut(page)
          await page.screenshot({
            path: output(`settings-${scenario}-${language}-${theme}-${name}.png`),
          })
          if (scenario === 'missing') {
            await expectInView(
              page,
              page.getByRole('radio', {
                name: language === 'en' ? 'System' : '跟随系统',
              }),
            )
          }
          // The page is read from top to bottom, so the rest is captured further down.
          await page
            .locator('main .overflow-y-auto')
            .first()
            .evaluate((scroller) => {
              scroller.scrollTop = scroller.scrollHeight
            })
          await page.screenshot({
            path: output(`settings-${scenario}-${language}-${theme}-${name}-end.png`),
          })
          expect(errors).toEqual([])
          await page.close()
        }
      }, 60_000)
    }
  }
})
