import { afterAll, beforeAll, expect, it } from 'bun:test'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium, type Browser } from 'playwright-core'
import { serveApp } from './harness'
import { openApp, output, SIZES } from './shellPage'

/** The folder of design mockups to compare with, named by IRODORI_DESIGN_DIR; unset, the
 * comparison is skipped. */
const DESIGN = process.env.IRODORI_DESIGN_DIR ?? ''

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

for (const [theme, mockup] of [['light', 'RecordingsV2.dc.html']] as const) {
  const file = path.join(DESIGN, mockup)
  it.skipIf(!DESIGN || !(await Bun.file(file).exists()))(
    `places the shell like the ${theme} mockup`,
    async () => {
      const design = await browser.newPage({ viewport: SIZES.design })
      await design.goto(pathToFileURL(file).href)
      await design.waitForTimeout(500)
      const left = await design.screenshot()

      const { page, errors } = await openApp(
        browser,
        new URL('/models?model=project:p-yui&step=recordings&scenario=ready', server.url),
        SIZES.design,
        { language: 'zh-CN', theme },
      )
      await page.getByRole('region', { name: '状态', exact: true }).getByText('就绪').waitFor()
      await page.waitForTimeout(500)
      const right = await page.screenshot()

      const sheet = await browser.newPage({
        viewport: { width: SIZES.design.width * 2 + 12, height: SIZES.design.height },
      })
      const image = (data: Buffer) => `<img src="data:image/png;base64,${data.toString('base64')}">`
      await sheet.setContent(
        `<body style="margin:0;display:flex;gap:12px;background:#f0819a">${image(left)}${image(right)}</body>`,
      )
      await sheet.screenshot({
        path: output(theme === 'light' ? 'compare-shell.png' : 'compare-shell-dark.png'),
      })
      expect(errors).toEqual([])
    },
    60_000,
  )
}
