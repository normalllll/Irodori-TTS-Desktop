import { expect } from 'bun:test'
import path from 'node:path'
import type { Browser, Page, ViewportSize } from 'playwright-core'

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
  await page.getByRole('navigation').waitFor()
  return { page, errors }
}

/** The idle mock scenarios take the simulated trainings out within their first ticks. */
export const settle = (page: Page) => page.waitForTimeout(2000)

/** No sideways scrolling anywhere, and no button or single line of text cut off. */
export async function expectNothingCut(page: Page, within = 'body') {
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
