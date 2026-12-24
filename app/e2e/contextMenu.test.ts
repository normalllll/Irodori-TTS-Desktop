import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chromium, type Browser, type Locator, type Page } from 'playwright-core'
import { serveApp } from './harness'
import { expectInView, openApp, output, settle, SIZES, type Look } from './shellPage'

/** The right click: the menu of the web view never, the app's own on text and on list rows. */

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

declare global {
  interface Window {
    /** Whether each right click was kept from the browser. */
    rightClicks: boolean[]
  }
}

async function open(path: string, look: Look = {}, viewport = SIZES.design) {
  const url = new URL(path, server.url)
  if (!url.searchParams.has('scenario')) url.searchParams.set('scenario', 'ready')
  const opened = await openApp(browser, url, viewport, look)
  const { page } = opened
  page.setDefaultTimeout(8000)
  await page
    .context()
    .grantPermissions(['clipboard-read', 'clipboard-write'], { origin: server.url.origin })
  await page.evaluate(() => {
    window.rightClicks = []
    window.addEventListener(
      'contextmenu',
      (event) => {
        if (event.isTrusted) window.rightClicks.push(event.defaultPrevented)
      },
      { capture: true },
    )
  })
  const requests: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    // The app tells the backend its language by itself.
    if (request.method() !== 'GET' && pathname !== '/v1/settings')
      requests.push(`${request.method()} ${pathname}`)
  })
  await settle(page)
  return { ...opened, requests }
}

const menu = (page: Page) => page.getByRole('menu')
const items = (page: Page) => page.getByRole('menuitem').allInnerTexts()
const choose = (page: Page, name: string) =>
  page.getByRole('menuitem', { name, exact: true }).click()
const closed = (page: Page) => menu(page).waitFor({ state: 'detached' })
const disabled = (page: Page) =>
  page
    .getByRole('menuitem')
    .evaluateAll((all) =>
      all
        .filter((item) => item.getAttribute('aria-disabled') === 'true')
        .map((item) => item.textContent),
    )
const setClipboard = (page: Page, text: string) =>
  page.evaluate((value) => navigator.clipboard.writeText(value), text)
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText())
const shot = (page: Page, name: string) =>
  page.screenshot({ path: output(`context-menu-${name}.png`) })
const hasFocus = (field: Locator) => field.evaluate((element) => element === document.activeElement)

const projects = (page: Page) =>
  page.getByRole('complementary', { name: 'Projects and LoRA models', exact: true })

describe('the menu of the web view', () => {
  it('stays away everywhere, and nothing opens where there is nothing to do', async () => {
    for (const path of ['/start?scenario=missing', '/generate', '/models', '/settings']) {
      const { page, errors } = await open(path)
      const places = [
        page.getByRole('navigation').first(),
        page.getByRole('heading').first(),
        page.locator('main'),
      ]
      for (const place of places)
        await place.click({ button: 'right', force: true, position: { x: 3, y: 3 } })
      await page.mouse.click(600, 12, { button: 'right' })
      expect(await page.evaluate(() => window.rightClicks)).toEqual([true, true, true, true])
      expect(await menu(page).count()).toBe(0)
      expect(errors).toEqual([])
      await page.close()
    }
  }, 60_000)
})

describe('the menu of text', () => {
  it('cuts, copies, pastes and selects in a field', async () => {
    const { page, errors } = await open('/models')
    const field = page.getByRole('searchbox')
    await field.fill('haru yui')
    await field.selectText()
    await setClipboard(page, '')

    await field.click({ button: 'right' })
    expect(await items(page)).toEqual(['Cut', 'Copy', 'Paste', 'Select all'])
    expect(await disabled(page)).toEqual([])
    await choose(page, 'Cut')
    await closed(page)
    expect(await clipboard(page)).toBe('haru yui')
    expect(await field.inputValue()).toBe('')
    // React has the new value too: the list is no longer filtered.
    await projects(page).getByRole('button', { name: /^yui/ }).waitFor()
    expect(await hasFocus(field)).toBe(true)

    await field.click({ button: 'right' })
    expect(await disabled(page)).toEqual(['Cut', 'Copy', 'Select all'])
    await choose(page, 'Paste')
    await closed(page)
    expect(await field.inputValue()).toBe('haru yui')
    await page.keyboard.press('Control+z')
    expect(await field.inputValue()).toBe('')
    await page.keyboard.press('Control+y')
    expect(await field.inputValue()).toBe('haru yui')

    await field.click({ button: 'right' })
    await choose(page, 'Select all')
    await closed(page)
    await setClipboard(page, 'mio')
    await field.click({ button: 'right' })
    await choose(page, 'Paste')
    await closed(page)
    expect(await field.inputValue()).toBe('mio')
    expect(errors).toEqual([])
    await page.close()
  }, 30_000)

  it('does the same in the tag editor', async () => {
    const { page, errors } = await open('/generate')
    const editor = page.locator('.cm-content').first()
    const text = () => page.locator('.cm-line').allInnerTexts()
    await editor.click()
    await page.keyboard.press('Control+a')
    await page.keyboard.press('Delete')
    await setClipboard(page, 'おはよう\n[laugh]こんにちは')
    await editor.click({ button: 'right' })
    await choose(page, 'Paste')
    await closed(page)
    expect((await text()).length).toBe(2)
    expect((await text())[0]).toBe('おはよう')

    await editor.click({ button: 'right' })
    await choose(page, 'Select all')
    await closed(page)
    expect(await hasFocus(editor)).toBe(true)
    await setClipboard(page, '')
    await page
      .locator('.cm-line')
      .first()
      .click({ button: 'right', position: { x: 10, y: 8 } })
    await choose(page, 'Copy')
    await closed(page)
    expect(await clipboard(page)).toBe('おはよう\n[laugh]こんにちは')
    await page
      .locator('.cm-line')
      .first()
      .click({ button: 'right', position: { x: 10, y: 8 } })
    await choose(page, 'Cut')
    await closed(page)
    expect((await text()).join('')).not.toContain('おはよう')
    await page.keyboard.press('Control+z')
    expect((await text())[0]).toBe('おはよう')
    expect(errors).toEqual([])
    await page.close()
  }, 30_000)

  it('leaves the field, and the dialog or popover it is in, as they are', async () => {
    const { page, errors, requests } = await open('/models?model=project:p-yui&step=recordings')
    // This field closes when it is left.
    await page.getByRole('button', { name: 'Add caption' }).click()
    const caption = page.getByRole('textbox', { name: 'New style caption' })
    await caption.fill('calm')
    await setClipboard(page, ' voice')
    await caption.press('End')
    await caption.click({ button: 'right', position: { x: 150, y: 15 } })
    await choose(page, 'Paste')
    await closed(page)
    expect(await caption.inputValue()).toBe('calm voice')
    // And this one saves.
    const voice = page.getByRole('textbox', { name: 'Voice caption' })
    await voice.fill('a low voice')
    await voice.click({ button: 'right' })
    await page.keyboard.press('Escape')
    await closed(page)
    expect(await hasFocus(voice)).toBe(true)
    expect(requests).toEqual([])
    // A press elsewhere leaves the field, which then saves.
    await voice.click({ button: 'right' })
    const other = page.getByRole('searchbox')
    await other.click()
    await closed(page)
    expect(await hasFocus(other)).toBe(true)
    await page.waitForTimeout(200)
    expect(requests).toEqual(['PUT /v1/projects/p-yui/voice-captions'])

    await page.goto(new URL('/generate?scenario=ready', server.url).href)
    await page.getByRole('button', { name: 'Choose a model' }).click()
    const search = page.getByRole('dialog').getByRole('searchbox')
    await search.click({ button: 'right' })
    await choose(page, 'Paste')
    await closed(page)
    expect(await search.inputValue()).toBe(' voice')
    await search.click({ button: 'right' })
    await page.keyboard.press('Escape')
    await closed(page)
    expect(await search.isVisible()).toBe(true)

    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /^All \d+/ }).click()
    const filter = page.getByRole('textbox', { name: 'Filter by text or model' })
    await filter.click({ button: 'right' })
    await page.keyboard.press('Escape')
    await closed(page)
    await filter.click({ button: 'right' })
    await page.getByRole('dialog').getByRole('heading').click()
    await closed(page)
    expect(await filter.isVisible()).toBe(true)
    expect(errors).toEqual([])
    await page.close()
  }, 40_000)

  it('opens from the keyboard and offers only Copy for text that is read', async () => {
    const { page, errors } = await open('/settings')
    const path = page.locator('.select-text').first()
    await path.click({ clickCount: 3 })
    await path.click({ button: 'right' })
    expect(await items(page)).toEqual(['Copy'])
    await setClipboard(page, '')
    await choose(page, 'Copy')
    await closed(page)
    expect((await clipboard(page)).trim()).toBe((await path.innerText()).trim())

    await page.goto(new URL('/models?scenario=ready', server.url).href)
    const field = page.getByRole('searchbox')
    await field.fill('yui')
    await page.keyboard.press('Shift+F10')
    await menu(page).waitFor()
    await page.keyboard.press('End')
    await page.keyboard.press('Enter')
    await closed(page)
    await page.keyboard.type('m')
    expect(await field.inputValue()).toBe('m')
    expect(errors).toEqual([])
    await page.close()
  }, 30_000)
})

describe('the menu of a row', () => {
  it('has the actions of the project page, for a project that is not open', async () => {
    const { page, errors, requests } = await open('/models?model=project:p-yui&step=recordings')
    await page.getByRole('button', { name: 'Project actions' }).click()
    const own = await items(page)
    await page.keyboard.press('Escape')
    await closed(page)

    const row = projects(page).getByRole('button', { name: /^haru/ }).first()
    await row.click({ button: 'right' })
    expect((await items(page)).filter((name) => name !== 'Restore the default picture')).toEqual(
      own.filter((name) => name !== 'Restore the default picture'),
    )
    expect(page.url()).toContain('p-yui')
    await shot(page, 'project-en-light')
    await page.keyboard.press('Escape')
    await closed(page)

    const other = projects(page).getByRole('button').filter({ hasText: 'recordings' }).nth(-2)
    const name = (await other.locator('span.truncate').first().innerText()).trim()
    await other.focus()
    await page.keyboard.press('Shift+F10')
    await menu(page).waitFor()
    await choose(page, 'Rename')
    const input = page.getByRole('dialog').getByRole('textbox')
    expect(await input.inputValue()).toBe(name)
    await input.fill('renamed')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    const renamed = projects(page).getByRole('button', { name: /^renamed/ })
    await renamed.click({ button: 'right' })
    await choose(page, 'Delete project and files')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
    expect(requests.filter((item) => item.startsWith('DELETE'))).toEqual([])
    await renamed.click({ button: 'right' })
    await choose(page, 'Delete project and files')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete files' }).click()
    await renamed.waitFor({ state: 'detached' })
    expect(page.url()).toContain('p-yui')
    expect(errors).toEqual([])
    await page.close()
  }, 40_000)

  it('has the actions of a LoRA model, also in the narrow list', async () => {
    const { page, errors, requests } = await open(
      '/models?model=project:p-yui&step=recordings',
      {},
      SIZES.minimum,
    )
    const list = page.getByRole('button', { name: 'List', exact: true })
    const row = page.getByRole('dialog').getByRole('button', { name: 'kaede-narration' })
    await list.click()
    await row.click({ button: 'right' })
    expect(await items(page)).toEqual([
      'Use for generation',
      'Rename',
      'Move to category',
      'Change picture',
      'Export LoRA model package',
      'Delete files',
    ])
    await expectInView(page, menu(page))
    await shot(page, 'lora-narrow-en-light')
    // Esc closes the menu and leaves the list open.
    await page.keyboard.press('Escape')
    await closed(page)
    expect(await row.isVisible()).toBe(true)
    await row.click({ button: 'right' })
    await choose(page, 'Delete files')
    const question = page.getByRole('alertdialog')
    expect(await question.innerText()).toContain('kaede-narration')
    await question.getByRole('button', { name: 'Cancel' }).click()
    expect(requests).toEqual([])
    await list.click()
    await row.click({ button: 'right' })
    await choose(page, 'Use for generation')
    await page.waitForURL(/\/generate/)
    expect(errors).toEqual([])
    await page.close()
  }, 40_000)

  it('acts on the one recording, and removes it only after asking', async () => {
    const { page, errors, requests } = await open('/models?model=project:p-yui&step=recordings')
    // By its markup: while a menu is open the page behind it has no roles.
    const rows = page.locator('[role=list][aria-label=Recordings] > [role=listitem]')
    const state = () =>
      rows.evaluateAll((all) =>
        all.map((row) => [
          row.querySelector('[role=checkbox]')?.getAttribute('aria-checked'),
          row.querySelector('[aria-current]') !== null,
          row.querySelector('[aria-pressed]')?.getAttribute('aria-pressed'),
        ]),
      )
    const before = await state()
    await rows.nth(2).click({ button: 'right', position: { x: 22, y: 22 } })
    expect(await items(page)).toEqual(['Transcribe again', 'Delete this recording'])
    await page.keyboard.press('Escape')
    await closed(page)
    await rows.nth(2).click({ button: 'right', position: { x: 56, y: 22 } })
    expect(await state()).toEqual(before)
    await shot(page, 'recording-en-light')
    await choose(page, 'Delete this recording')
    const question = page.getByRole('alertdialog')
    await question.getByRole('button', { name: 'Cancel' }).click()
    expect(requests).toEqual([])
    await rows.nth(2).click({ button: 'right' })
    await choose(page, 'Delete this recording')
    await question.getByRole('button', { name: 'Delete' }).click()
    await question.waitFor({ state: 'detached' })
    expect(requests).toEqual(['POST /v1/projects/p-yui/materials/remove'])
    expect(errors).toEqual([])
    await page.close()
  }, 40_000)

  it('has the actions of a recent generation', async () => {
    const { page, errors, requests } = await open('/generate')
    const rows = page.locator('[aria-labelledby=generate-recent] li')
    await rows.nth(1).click({ button: 'right' })
    expect(await items(page)).toEqual(['Generate again', 'Reuse parameters', 'Delete'])
    expect(await rows.nth(1).locator('[aria-current]').getAttribute('aria-current')).toBe('false')
    await choose(page, 'Delete')
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
    expect(requests).toEqual([])
    expect(errors).toEqual([])
    await page.close()
  }, 30_000)
})
