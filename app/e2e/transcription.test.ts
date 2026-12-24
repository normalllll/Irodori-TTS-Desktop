import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chromium, type Browser, type Page } from 'playwright-core'
import { serveApp } from './harness'
import { expectNothingCut, openApp, output, settle, SIZES, type Look } from './shellPage'

/** Transcription models, what a transcription asks before it starts, and the projects and
 * packages the models page lists. */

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

async function open(query: string, scenario = 'ready', look: Look = {}, viewport = SIZES.minimum) {
  const url = new URL(`/models?${query}&scenario=${scenario}`, server.url)
  const opened = await openApp(browser, url, viewport, look)
  opened.page.setDefaultTimeout(8000)
  const requests: { path: string; body: Record<string, unknown> }[] = []
  opened.page.on('request', (request) => {
    if (request.method() === 'POST')
      requests.push({
        path: new URL(request.url()).pathname,
        body: JSON.parse(request.postData() || '{}') as Record<string, unknown>,
      })
  })
  await settle(opened.page)
  // Nothing transcribes while the training the mock starts with runs.
  await opened.page.evaluate(() =>
    fetch('http://127.0.0.1:8765/v1/projects/p-haru/runs/r-haru-3/stop', {
      method: 'POST',
      headers: { Authorization: 'Bearer mock-token' },
    }),
  )
  await opened.page
    .getByText('Available once the current task ends.')
    .waitFor({ state: 'detached' })
  const sent = (end: string) => requests.filter((item) => item.path.endsWith(end))
  return { ...opened, sent }
}

const recordings = (project: string) => `model=project:${project}&step=recordings`
const shot = (page: Page, name: string) =>
  page.screenshot({ path: output(`transcription-${name}.png`) })

describe('transcription', () => {
  it('asks before it downloads a model, with its name and size', async () => {
    const { page, errors, sent } = await open(recordings('p-new'), 'failed')
    const start = page.getByRole('main').getByRole('button', { name: 'Import recordings' }).last()
    await start.click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByText('Whisper large-v3 (3.1 GB)').waitFor()
    await shot(page, 'download')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(sent('/transcribe').map(({ body }) => body.download)).toEqual([false])
    await start.click()
    await dialog.getByRole('button', { name: 'Download and transcribe' }).click()
    await page.waitForTimeout(200)
    expect(sent('/transcribe').map(({ body }) => body.download)).toEqual([false, false, true])
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('asks only for the add-on of a model whose files are there', async () => {
    const { page, errors, sent } = await open(recordings('p-new'), 'addon')
    await page.getByRole('main').getByRole('button', { name: 'Import recordings' }).last().click()
    const dialog = page.getByRole('alertdialog')
    await dialog.getByText('Fun-ASR-Nano add-on (58 MB)').waitFor()
    expect(await dialog.innerText()).not.toMatch(/GB|Whisper/)
    await shot(page, 'addon')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(sent('/transcribe').map(({ body }) => body.download)).toEqual([false])
    await page.getByRole('link', { name: 'Settings' }).click()
    const card = page.getByRole('region', { name: 'ASR models' })
    await card
      .getByRole('combobox', { name: 'Speech recognition (ASR) model' })
      .getByText('Fun-ASR-Nano')
      .waitFor()
    await card.getByText('Fun-ASR-Nano still needs its add-on (58 MB).', { exact: false }).waitFor()
    await page.getByRole('link', { name: 'Start' }).click()
    const row = page.getByRole('listitem').filter({ hasText: 'Fun-ASR-Nano' })
    await row.getByText('Add-on missing · 58 MB').waitFor()
    await page.getByRole('button', { name: 'Download 58 MB' }).waitFor()
    await expectNothingCut(page)
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('keeps transcripts people edited unless it is told to replace them', async () => {
    const { page, errors, sent } = await open(recordings('p-yui'))
    const again = async () => {
      await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
      await page.getByRole('menuitem', { name: /^Transcribe the \d+ listed/ }).click()
      return page.getByRole('alertdialog')
    }
    let dialog = await again()
    await dialog.getByText('The text of 83 recordings will be replaced.').waitFor()
    await dialog.getByText('3 were edited or reviewed by hand').waitFor()
    await shot(page, 'replace')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    expect(sent('/transcribe')).toEqual([])

    dialog = await again()
    await dialog.getByRole('checkbox').click()
    await dialog.getByRole('button', { name: 'Transcribe again' }).click()
    await page.getByRole('status').getByText('Transcribed 86 recordings again.').waitFor()
    expect(sent('/transcribe').map(({ body }) => body.replace_edited)).toEqual([true])
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('removes edited recordings with an import of other cuts only when told to', async () => {
    const { page, errors, sent } = await open(recordings('p-yui'))
    const importUncut = async () => {
      await page.getByRole('main').getByRole('button', { name: 'Import recordings' }).last().click()
      return page.getByRole('alertdialog')
    }
    await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitemcheckbox', { name: /^Split recordings/ }).click()
    await page.keyboard.press('Escape')
    let dialog = await importUncut()
    await dialog.getByText('Delete 3 recordings edited by hand?').waitFor()
    await shot(page, 'remove-edited')
    // Cancel is what Enter answers.
    await page.keyboard.press('Enter')
    await dialog.waitFor({ state: 'detached' })
    expect(sent('/transcribe').map(({ body }) => body.remove_edited)).toEqual([[]])

    dialog = await importUncut()
    await dialog.getByRole('button', { name: 'Delete and import' }).click()
    await page.getByRole('status').getByText('Imported 3 recordings.').waitFor()
    expect(sent('/transcribe').map(({ body }) => body.remove_edited)).toEqual([
      [],
      [],
      ['yui-1', 'yui-2', 'yui-4'],
    ])
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('says what an import brought and which files it skipped', async () => {
    const { page, errors } = await open(recordings('p-new'))
    await page.getByRole('main').getByRole('button', { name: 'Import recordings' }).last().click()
    const result = page.getByRole('status').filter({ hasText: 'Imported 3 recordings.' })
    await result.getByText('3 need review.').waitFor()
    await result.getByRole('button', { name: 'Skipped 3 files' }).click()
    await page.getByRole('dialog').getByText('broken/take_07.wav').waitFor()
    await shot(page, 'result')
    await page.keyboard.press('Escape')
    await result.getByRole('button', { name: 'Close' }).click()
    await result.waitFor({ state: 'detached' })
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('uses one choice of models on the recordings page and in Settings', async () => {
    const { page, errors } = await open(recordings('p-yui'))
    await page.getByRole('button', { name: 'ASR models' }).click()
    const check = page.getByRole('combobox', { name: 'Cross-check model' })
    await check.getByText('Qwen3-ASR 1.7B').waitFor()
    await check.click()
    await page.getByRole('option', { name: /Anime Whisper/ }).waitFor()
    await shot(page, 'models')
    await page.getByRole('option', { name: 'No cross-check' }).click()
    await page.getByText('possible recognition errors are not marked').waitFor()
    // One that is not installed is downloaded only after a yes.
    await check.click()
    await page.getByRole('option', { name: /Anime Whisper/ }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel' }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('link', { name: 'Settings' }).click()
    const card = page.getByRole('region', { name: 'ASR models' })
    await card
      .getByRole('combobox', { name: 'Cross-check model' })
      .getByText('No cross-check')
      .waitFor()
    await card.scrollIntoViewIfNeeded()
    await shot(page, 'settings')
    await expectNothingCut(page, 'main')
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})

describe('the list of models', () => {
  it('shows a project whose folder is gone and finds it again', async () => {
    const { page, errors, sent } = await open(recordings('p-yui'), 'ready', {}, SIZES.design)
    const list = page.getByRole('complementary')
    const missing = list.getByRole('button', { name: /rin · Audiobook/ })
    await missing.getByText('Folder not found').waitFor()
    await missing.click()
    await page.getByRole('dialog').getByText('D:\\Voices\\rin').waitFor()
    await shot(page, 'missing')
    // The folder holds a project of another name: only the user can tell whether it is this one.
    await page.getByRole('button', { name: 'Locate' }).click()
    const question = page.getByRole('alertdialog')
    await question.getByText('called “Folder”, not “rin · Audiobook”').waitFor()
    await shot(page, 'relocate-other')
    await question.getByRole('button', { name: 'Cancel' }).click()
    await missing.getByText('Folder not found').waitFor()
    expect(sent('/relocate').map(({ body }) => body.confirmed)).toEqual([false])
    await missing.click()
    await page.getByRole('button', { name: 'Locate' }).click()
    await question.getByRole('button', { name: 'Use this folder' }).click()
    await missing.getByText('Folder not found').waitFor({ state: 'detached' })
    expect(sent('/relocate').map(({ body }) => body.confirmed)).toEqual([false, false, true])

    await list.getByRole('button', { name: /1 project in the project folder/ }).click()
    await page.getByRole('button', { name: 'Add hina · Test lines to the list' }).click()
    await list.getByRole('button', { name: /^hina · Test lines/ }).waitFor()
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  // In a smaller window the list is a menu of names.
  for (const size of ['design', 'laptop'] as const) {
    it(`shows the state of each entry at the ${size} size, in full on hover`, async () => {
      const { page, errors } = await open(recordings('p-yui'), 'ready', {}, SIZES[size])
      const line = (text: string | RegExp) => page.getByTitle(text, { exact: true }).first()
      await line('Ready · 86 recordings').waitFor()
      for (const text of ['Untrained · 12 recordings', 'Ready · 86 recordings', /^Trained · \d/]) {
        const cut = await line(text)
          .locator('.truncate')
          .evaluate((element) => element.scrollWidth > element.clientWidth)
        expect(cut).toBe(false)
      }
      // What a LoRA model comes from may be cut off, its steps never are.
      const packaged = line(/^\d+ steps · LoRA model package$/)
      await packaged.scrollIntoViewIfNeeded()
      const seen = await packaged.locator('.truncate').evaluate((element) => {
        const range = document.createRange()
        const text = element.firstChild!
        range.setStart(text, 0)
        range.setEnd(text, text.textContent!.indexOf(' steps') + ' steps'.length)
        return range.getBoundingClientRect().right <= element.getBoundingClientRect().right
      })
      expect(seen).toBe(true)
      await shot(page, `states-${size}`)
      expect(errors).toEqual([])
      await page.close()
    }, 60_000)
  }

  it('lets the user choose which models of a package to import', async () => {
    const { page, errors, sent } = await open(recordings('p-yui'), 'ready', {}, SIZES.design)
    await page.getByRole('button', { name: 'New', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Import LoRA model package' }).click()
    await dialog.getByRole('heading', { name: 'Choose LoRA models to import' }).waitFor()
    const unusable = dialog.getByRole('listitem').filter({ hasText: 'other-voice' })
    expect(await unusable.getByRole('checkbox').getAttribute('aria-disabled')).toBe('true')
    await dialog.getByText('akane-story 1000').click()
    await shot(page, 'package')
    await dialog.getByRole('button', { name: 'Import 2 LoRA models' }).click()
    await dialog.waitFor({ state: 'detached' })
    expect(sent('/import').map(({ body }) => body.folder)).toEqual([
      'akane-story',
      'akane-story/checkpoint_0001000',
    ])
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})
