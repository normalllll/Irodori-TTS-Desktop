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
  openApp(browser, new URL(`/start?scenario=${scenario}`, server.url), viewport, look)

describe('start page', () => {
  it('downloads what is missing and shows the progress', async () => {
    const { page, errors } = await open('missing')
    const summary = page.getByRole('region', { name: 'Summary' })
    await summary.getByRole('heading', { name: '4 things left' }).waitFor()
    await page.getByRole('img', { name: 'Something is still needed' }).waitFor()

    await settle(page)
    await summary.getByRole('button', { name: /^Download [\d.]+ GB$/ }).click()
    await summary.getByRole('heading', { name: 'Downloading' }).waitFor()
    await page.getByTestId('download-progress').getByText(/MB\/s/).waitFor()
    await page.getByRole('region', { name: 'Status' }).getByText('Download').first().waitFor()
    await expectNothingCut(page)

    await summary.getByRole('button', { name: 'Pause' }).click()
    await page
      .getByRole('button', { name: /^Continue / })
      .first()
      .waitFor()
    expect(errors).toEqual([])
  }, 60_000)

  it('lists the compute environment first and imports it from wheel files', async () => {
    const { page, errors } = await open('missing')
    const models = page.getByRole('region', { name: 'Models' })
    const title = 'Compute environment (PyTorch 2.11 · CUDA 12.8)'
    const row = models.getByRole('listitem').filter({ hasText: title })
    await row.waitFor()
    expect(await models.getByRole('listitem').first().innerText()).toContain(title)
    await row.getByText('2.8 GB', { exact: true }).waitFor()
    await row.getByRole('button', { name: `Download ${title}` }).waitFor()

    await settle(page)
    await row.getByRole('button', { name: `Import wheels… ${title}` }).click()
    await row
      .getByText(/^Downloading/)
      .first()
      .waitFor()
    await page.getByRole('region', { name: 'Status' }).getByText(title.split(' (')[0]!).waitFor()
    await row.getByText(/^Downloaded/).waitFor({ timeout: 40_000 })
    await page
      .getByRole('region', { name: 'Summary' })
      .getByRole('heading', { name: '3 things left' })
      .waitFor()
    expect(errors).toEqual([])
  }, 60_000)

  it('refuses to generate until the compute environment is there', async () => {
    const { page, errors } = await openApp(
      browser,
      new URL('/generate?voice=r-sora-1&scenario=missing', server.url),
      SIZES.laptop,
    )
    await page.getByRole('img', { name: 'Something is still needed' }).waitFor()
    const main = page.locator('main')
    await main.getByRole('button', { name: 'Clear', exact: true }).click()
    await page.locator('.cm-content').click()
    await page.keyboard.insertText('こんにちは。')
    await page.keyboard.press('Escape')
    await main.getByRole('button', { name: 'Generate', exact: true }).click()
    await main
      .getByRole('alert')
      .getByText('Download the compute environment on the Start page first.')
      .waitFor()
    expect(errors).toEqual([])
  }, 60_000)

  it('shows what is downloading and what waits for it', async () => {
    const { page, errors } = await open('downloading')
    const rows = page.getByRole('region', { name: 'Models' }).getByRole('listitem')
    await rows.filter({ hasText: 'Downloading' }).first().waitFor()
    await rows.filter({ hasText: 'Waiting' }).first().waitFor()
    expect(errors).toEqual([])
  }, 60_000)

  it('offers a retry for a failed model', async () => {
    const { page, errors } = await open('failed')
    await page.getByRole('heading', { name: 'A download failed' }).waitFor()
    await page.getByRole('main').getByText('model.safetensors', { exact: false }).waitFor()
    await page.getByRole('button', { name: /^Retry Qwen3-ASR/ }).click()
    await page.getByRole('heading', { name: 'Downloading' }).waitFor()
    expect(errors).toEqual([])
  }, 60_000)

  it('leads on to a new model when everything is there', async () => {
    const { page, errors } = await open('ready')
    await page.getByRole('heading', { name: 'All set' }).waitFor()
    await page.getByRole('button', { name: 'New model' }).click()
    await page.waitForURL(/\/models\?.*create=true/)
    expect(errors).toEqual([])
  }, 60_000)

  for (const scenario of ['missing', 'downloading', 'failed', 'ready', 'long']) {
    for (const [name, viewport] of [
      ['1280x688', SIZES.laptop],
      ['1024x640', SIZES.minimum],
      ['1440x900', SIZES.design],
    ] as const) {
      it(`fits ${name} in the ${scenario} state`, async () => {
        for (const language of ['en', 'zh-CN'] as const) {
          const theme = language === 'en' ? 'light' : 'dark'
          const { page, errors } = await open(scenario, viewport, { language, theme })
          const summary = page.locator('main section[data-state]')
          await summary.waitFor()
          await settle(page)
          await expectNothingCut(page)
          await expectInView(page, summary.locator('button').last())
          await page.screenshot({
            path: output(`start-${scenario}-${language}-${theme}-${name}.png`),
          })
          expect(errors).toEqual([])
          await page.close()
        }
      }, 60_000)
    }
  }
})
