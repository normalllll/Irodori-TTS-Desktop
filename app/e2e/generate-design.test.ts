import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chromium, type Browser } from 'playwright-core'
import { serveApp } from './harness'

/*
 * Writes the design mockup and the page side by side, for looking at. The mockups come from
 * the folder IRODORI_DESIGN_DIR names; without it the comparison is left out.
 */

const MOCKUPS = process.env.IRODORI_DESIGN_DIR ?? ''
const OUTPUT = path.join(import.meta.dir, 'output')
const SIZE = { width: 1440, height: 900 }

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

async function mockup(name: string): Promise<Buffer> {
  const page = await browser.newPage({ viewport: SIZE })
  await page.goto(pathToFileURL(path.join(MOCKUPS, `${name}.dc.html`)).href)
  await page.evaluate(() => document.fonts.ready)
  const image = await page.screenshot({ path: path.join(OUTPUT, `design-${name}.png`) })
  await page.close()
  return image
}

/** The page in the mockup's state: the example, four characters selected, an output. */
async function generatePage(colorScheme: 'light' | 'dark', name: string): Promise<Buffer> {
  const page = await browser.newPage({ viewport: SIZE, locale: 'zh-CN', colorScheme })
  const errors: Error[] = []
  page.on('pageerror', (error) => errors.push(error))
  await page.goto(new URL('/generate?loraModel=r-sora-1', server.url).href)
  await page.getByText('yui_calm_01.wav').waitFor()
  await page.getByRole('button', { name: '填入示例' }).click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+End')
  await page.keyboard.press('Home')
  // Past the chip and "ほら、", then "ちゃんと".
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight')
  await page.getByRole('region', { name: '输出' }).getByText('/ 0:11.4').waitFor()
  await page.waitForTimeout(800)
  const image = await page.screenshot({ path: path.join(OUTPUT, `page-${name}.png`) })
  expect(errors).toEqual([])
  await page.close()
  return image
}

async function sideBySide(left: Buffer, right: Buffer, name: string): Promise<void> {
  const page = await browser.newPage({
    viewport: { width: SIZE.width * 2 + 24, height: SIZE.height },
  })
  const image = (data: Buffer) =>
    `<img width="${SIZE.width}" height="${SIZE.height}" src="data:image/png;base64,${data.toString('base64')}">`
  await page.setContent(
    `<body style="margin:0;display:flex;gap:24px;background:#ff00ff">${image(left)}${image(right)}</body>`,
  )
  await page.screenshot({ path: path.join(OUTPUT, `compare-${name}.png`) })
  await page.close()
}

describe.skipIf(!existsSync(MOCKUPS))('the generate page beside its mockup', () => {
  for (const [name, scheme] of [
    ['Main', 'light'],
    ['MainDark', 'dark'],
  ] as const) {
    it(`writes the ${scheme} comparison`, async () => {
      await sideBySide(await mockup(name), await generatePage(scheme, name), name)
    }, 60_000)
  }
})
