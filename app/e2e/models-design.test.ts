import { afterAll, beforeAll, expect, it } from 'bun:test'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { chromium, type Browser, type Page } from 'playwright-core'
import { serveApp } from './harness'

/**
 * Puts the models page beside the design canvas it reproduces, at 1440×900 in both themes:
 * `e2e/output/compare-<name>.png`, the mockup on the left.
 */

/** The folder of design mockups, named by IRODORI_DESIGN_DIR. */
const DESIGN = process.env.IRODORI_DESIGN_DIR ?? ''
const OUTPUT = path.join(import.meta.dir, 'output')
const VIEWPORT = { width: 1440, height: 900 }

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

/** Fills the design canvas templates (`sc-for`, `{{ }}`) from the page's `renderVals`, as the
 * canvas runtime does. Runs in the mockup's page. */
function expandDesign() {
  const script = document.querySelector('script[data-dc-script]')?.textContent ?? ''
  class DCLogic {
    state: Record<string, unknown> = {}
    setState() {}
  }
  const Component = new Function('DCLogic', `${script}; return Component`)(DCLogic)
  const values = new Component({}).renderVals() as Record<string, unknown>
  const evaluate = (expr: string, scope: Record<string, unknown>) => {
    try {
      return new Function(...Object.keys(scope), `return (${expr})`)(...Object.values(scope))
    } catch {
      return ''
    }
  }
  const fill = (text: string, scope: Record<string, unknown>) =>
    text.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, expr: string) => {
      const value = evaluate(expr, scope)
      return typeof value === 'function' ? '' : String(value ?? '')
    })
  const walk = (node: Node, scope: Record<string, unknown>) => {
    if (node.nodeType === Node.TEXT_NODE) {
      node.textContent = fill(node.textContent ?? '', scope)
      return
    }
    if (!(node instanceof Element)) return
    if (node.tagName === 'SC-FOR') {
      const listExpr = (node.getAttribute('list') ?? '').replace(/^\{\{\s*|\s*\}\}$/g, '')
      const name = node.getAttribute('as') ?? 'item'
      const list = (evaluate(listExpr, scope) as unknown[]) ?? []
      const fragment = document.createDocumentFragment()
      for (const item of list) {
        const holder = document.createElement('div')
        holder.innerHTML = node.innerHTML
        for (const child of Array.from(holder.childNodes)) walk(child, { ...scope, [name]: item })
        fragment.append(...Array.from(holder.childNodes))
      }
      node.replaceWith(fragment)
      return
    }
    for (const attribute of Array.from(node.attributes)) {
      if (!attribute.value.includes('{{')) continue
      if (/^on/i.test(attribute.name)) node.removeAttribute(attribute.name)
      else node.setAttribute(attribute.name, fill(attribute.value, scope))
    }
    for (const child of Array.from(node.childNodes)) walk(child, scope)
  }
  const root = document.querySelector('x-dc')
  if (root) for (const child of Array.from(root.childNodes)) walk(child, values)
}

async function mockup(name: string): Promise<Buffer> {
  const page = await browser.newPage({ viewport: VIEWPORT })
  await page.goto(`file:///${path.join(DESIGN, `${name}.dc.html`).replaceAll('\\', '/')}`)
  await page.evaluate(expandDesign)
  await page.waitForTimeout(800)
  const image = await page.screenshot()
  await page.close()
  return image
}

export async function openModels(
  search: string,
  options: { theme?: 'light' | 'dark'; language?: 'zh-CN' | 'en'; viewport?: typeof VIEWPORT } = {},
): Promise<Page> {
  const { theme = 'light', language = 'zh-CN', viewport = VIEWPORT } = options
  const page = await browser.newPage({ viewport, locale: language })
  await page.addInitScript(
    ([theme, language]) =>
      localStorage.setItem(
        'irodori.settings',
        JSON.stringify({ state: { theme, language, reduceMotion: true }, version: 0 }),
      ),
    [theme, language],
  )
  await page.goto(new URL(`/models${search}`, server.url).href)
  await page.getByRole('navigation').first().waitFor()
  return page
}

async function compare(name: string, left: Buffer, right: Buffer) {
  const page = await browser.newPage({
    viewport: { width: VIEWPORT.width * 2 + 16, height: VIEWPORT.height },
  })
  const image = (data: Buffer) => `<img src="data:image/png;base64,${data.toString('base64')}">`
  await page.setContent(
    `<body style="margin:0;display:flex;gap:16px;background:#888">${image(left)}${image(right)}</body>`,
  )
  await page.screenshot({ path: path.join(OUTPUT, `compare-${name}.png`) })
  await page.close()
}

// Without a mockup folder there is nothing to compare.
const compared = DESIGN && existsSync(DESIGN) ? it : it.skip

for (const theme of ['light', 'dark'] as const) {
  const suffix = theme === 'dark' ? 'Dark' : ''

  compared(
    `compares the recordings step with the mockup (${theme})`,
    async () => {
      const page = await openModels('?model=project:p-yui&step=recordings', { theme })
      const list = page.getByRole('list', { name: '录音' })
      await list.getByRole('listitem').nth(1).click()
      await page.getByRole('region', { name: '录音详情' }).getByText('yui_0002.wav').waitFor()
      await page.waitForTimeout(1200)
      const shot = await page.screenshot()
      await page.close()
      await compare(`recordings-${theme}`, await mockup(`Recordings${suffix}`), shot)
      expect(shot.length).toBeGreaterThan(0)
    },
    60_000,
  )

  compared(
    `compares the training step with the mockup (${theme})`,
    async () => {
      const page = await openModels('?model=project:p-haru&step=training', { theme })
      await page.getByRole('region', { name: '训练进度' }).waitFor()
      await page.waitForTimeout(2000)
      const shot = await page.screenshot()
      await page.close()
      await compare(`training-${theme}`, await mockup(`Training${suffix}`), shot)
      expect(shot.length).toBeGreaterThan(0)
    },
    60_000,
  )
}
