import { expect } from 'bun:test'
import path from 'node:path'
import type { Browser, Page, ViewportSize } from 'playwright-core'
import { catalogues } from '../src/i18n/catalogues'

export const SIZES = {
  laptop: { width: 1280, height: 688 },
  minimum: { width: 1024, height: 640 },
  design: { width: 1440, height: 900 },
} satisfies Record<string, ViewportSize>

export const output = (name: string) => path.join(import.meta.dir, 'output', name)

export interface Look {
  language?: 'zh-CN' | 'en'
  theme?: 'light' | 'dark'
}

/** Opens the app with the appearance already chosen, so no frame shows another one. */
export async function openApp(
  browser: Browser,
  url: URL,
  viewport: ViewportSize,
  { language = 'en', theme = 'light' }: Look = {},
) {
  const page = await browser.newPage({ viewport })
  const errors: Error[] = []
  page.on('pageerror', (error) => errors.push(error))
  await page.addInitScript(
    (state) => localStorage.setItem('irodori.settings', state),
    JSON.stringify({ state: { language, theme, reduceMotion: true }, version: 0 }),
  )
  await page.goto(url.href)
  // The models page has another one for its steps.
  await page.getByRole('navigation').first().waitFor()
  return { page, errors }
}

/** The idle mock scenarios take the simulated trainings out within their first ticks. */
export const settle = (page: Page) => page.waitForTimeout(2000)

const keysOf = (node: object, prefix: string): string[] =>
  Object.entries(node).flatMap(([name, value]) =>
    typeof value === 'object' ? keysOf(value as object, `${prefix}${name}.`) : [prefix + name],
  )
const KEYS = new Set(keysOf(catalogues.en, '').map((key) => key.replace(/_(one|other)$/, '')))

/** No translation key where its text should be. */
export async function expectNoKeys(page: Page) {
  const text = await page.locator('body').innerText()
  expect((text.match(/\w+(?:\.\w+)+/g) ?? []).filter((word) => KEYS.has(word))).toEqual([])
}

/** No sideways scrolling anywhere, and no button or single line of text cut off. */
export async function expectNothingCut(page: Page, within = 'body') {
  await expectNoKeys(page)
  const problems = await page.locator(within).evaluate((root) => {
    const found: string[] = []
    const label = (element: Element) =>
      `${element.tagName.toLowerCase()} "${(element.textContent ?? '').slice(0, 60)}"`
    if (document.documentElement.scrollWidth > window.innerWidth)
      found.push('page scrolls sideways')
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (!(element instanceof HTMLElement) || element.clientWidth === 0) continue
      // The tag editor scrolls its own lines.
      if (element.closest('.cm-editor')) continue
      const overflows = element.scrollWidth > element.clientWidth + 1
      if (!overflows) continue
      const style = getComputedStyle(element)
      if (style.textOverflow === 'ellipsis') found.push(`truncated ${label(element)}`)
      else if (element.tagName === 'BUTTON') found.push(`clipped ${label(element)}`)
      else if (style.overflowX === 'auto' || style.overflowX === 'scroll') {
        found.push(`scrolls sideways ${label(element)}`)
      }
    }
    return found
  })
  expect(problems).toEqual([])
}

/** Nothing of a page may lie in the strip at the top of the content column, where the window is
 * moved and its buttons sit. */
export async function expectClearOfTitleStrip(page: Page) {
  const found = await page.evaluate(() => {
    const strip = document.querySelector('[data-tauri-drag-region="true"]')!
    const { left, bottom, height } = strip.getBoundingClientRect()
    const inside = [...document.body.querySelectorAll('*')].filter((element) => {
      if (element.contains(strip) || strip.contains(element)) return false
      if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true }))
        return false
      const box = element.getBoundingClientRect()
      // One pixel boxes are the hidden inputs of switches and radios.
      return box.width > 1 && box.height > 1 && box.right > left && box.top < bottom
    })
    return {
      height,
      inside: inside.map((element) => `${element.tagName} ${element.textContent?.slice(0, 40)}`),
    }
  })
  expect(found).toEqual({ height: 52, inside: [] })
}

/** Whether the whole element is inside the window. */
export async function expectInView(page: Page, selector: ReturnType<Page['getByRole']>) {
  const box = await selector.boundingBox()
  const viewport = page.viewportSize()!
  expect(box).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width)
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height)
}
