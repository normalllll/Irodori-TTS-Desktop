import path from 'node:path'
import type { Browser, ViewportSize } from 'playwright-core'

/** The frontend built in mock mode; `E2E_BUILD` names another build folder under `app/`. */
const BUILD = path.join(import.meta.dir, '..', process.env.E2E_BUILD ?? 'dist-e2e')

/** Serves the build; a path that is not a file is a route of the single page application. */
export function serveApp() {
  return Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const file = Bun.file(path.join(BUILD, new URL(request.url).pathname))
      return new Response((await file.exists()) ? file : Bun.file(path.join(BUILD, 'index.html')))
    },
  })
}

export async function openPage(browser: Browser, url: URL, viewport: ViewportSize) {
  const page = await browser.newPage({ viewport, locale: 'en-US' })
  const errors: Error[] = []
  page.on('pageerror', (error) => errors.push(error))
  await page.goto(url.href)
  return { page, errors }
}
