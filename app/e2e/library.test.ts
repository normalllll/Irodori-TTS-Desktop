import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { chromium, type Browser, type Page } from 'playwright-core'
import { serveApp } from './harness'
import { expectNothingCut, openApp, output, settle, SIZES, type Look } from './shellPage'

/** What is done with many at a time: categories of models, records of one LoRA model, recordings,
 * the loaded model and the model files. */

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

async function open(path: string, look: Look = {}, viewport = SIZES.minimum) {
  const url = new URL(path, server.url)
  if (!url.searchParams.has('scenario')) url.searchParams.set('scenario', 'ready')
  const opened = await openApp(browser, url, viewport, look)
  opened.page.setDefaultTimeout(8000)
  const requests: { method: string; path: string; body: Record<string, unknown> }[] = []
  opened.page.on('request', (request) => {
    if (request.method() !== 'GET')
      requests.push({
        method: request.method(),
        path: new URL(request.url()).pathname,
        body: JSON.parse(request.postData() || '{}') as Record<string, unknown>,
      })
  })
  await settle(opened.page)
  const sent = (end: string) => requests.filter((item) => item.path.endsWith(end))
  return { ...opened, sent }
}

const shot = (page: Page, name: string) => page.screenshot({ path: output(`library-${name}.png`) })

const stopTraining = (page: Page) =>
  page.evaluate(() =>
    fetch('http://127.0.0.1:8765/v1/projects/p-haru/runs/r-haru-3/stop', {
      method: 'POST',
      headers: { Authorization: 'Bearer mock-token' },
    }),
  )

async function newCategory(page: Page, name: string) {
  await page.getByRole('button', { name: /^Order:/ }).click()
  await page.getByRole('menuitem', { name: 'New category' }).click()
  await page.getByRole('textbox', { name: 'Category name' }).fill(name)
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
}

describe('categories', () => {
  it('groups the models, in the picker as well, and keeps them when it is deleted', async () => {
    const { page, errors } = await open('/models?model=lora:kaede-narration', {}, SIZES.design)
    const list = page.getByRole('complementary', { name: 'Projects and LoRA models', exact: true })
    await newCategory(page, 'Work')
    await list.getByText('This category is empty').waitFor()

    const more = page.getByRole('button', { name: 'LoRA model actions' })
    await more.first().click()
    await page.getByRole('menuitem', { name: 'Move to category' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Work' }).click()
    const heading = list.getByRole('button', { name: /^Work/ })
    await list.getByText('This category is empty').waitFor({ state: 'detached' })
    await shot(page, 'categories-en-light')
    await heading.click()
    expect(await heading.getAttribute('aria-expanded')).toBe('false')
    await heading.click()

    await page.getByRole('link', { name: 'Generate' }).first().click()
    await page.getByRole('button', { name: 'Choose a model' }).click()
    const picker = page.getByRole('dialog', { name: 'Choose a model' })
    await picker.getByRole('group', { name: 'Work' }).getByText('kaede-narration').waitFor()
    await shot(page, 'picker-en-light')
    await page.keyboard.press('Escape')

    await page.getByRole('link', { name: 'Models' }).first().click()
    await page.getByRole('button', { name: 'Actions for the category Work' }).click()
    await page.getByRole('menuitem', { name: 'Delete category' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete category' }).click()
    await heading.waitFor({ state: 'detached' })
    await list.getByText('kaede-narration').first().waitFor()
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('are managed from the menu that stands for the column in a small window', async () => {
    const { page, errors } = await open('/models?model=lora:kaede-narration')
    const menu = page.getByRole('button', { name: 'List' })
    await menu.click()
    await newCategory(page, 'Work')
    await menu.click()
    const list = page.getByRole('dialog', { name: 'Projects and LoRA models', exact: true })
    await list.getByText('This category is empty').waitFor()
    await shot(page, 'categories-menu-en-light')
    await list.getByRole('button', { name: 'Actions for the category Work' }).click()
    await page.getByRole('menuitem', { name: 'Rename category' }).click()
    await page.getByRole('textbox', { name: 'Category name' }).fill('Private')
    await page.keyboard.press('Enter')
    await menu.click()
    await list.getByRole('button', { name: /^Private/ }).waitFor()
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('renames an imported model', async () => {
    const { page, errors } = await open('/models?model=lora:kaede-narration')
    await page.getByRole('button', { name: 'LoRA model actions' }).first().click()
    await page.getByRole('menuitem', { name: 'Rename' }).click()
    const name = page.getByRole('dialog').getByRole('textbox')
    expect(await name.inputValue()).toBe('kaede-narration')
    await name.fill('Kaede')
    await name.press('Enter')
    await page.getByRole('heading', { name: 'Kaede' }).waitFor()
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})

describe('the model picker', () => {
  it('finds a model by its project and says which project it is from', async () => {
    const { page, errors } = await open('/generate')
    await page.getByRole('button', { name: 'Choose a model' }).click()
    const picker = page.getByRole('dialog', { name: 'Choose a model' })
    await picker.getByRole('searchbox').fill('haru')
    expect(await picker.getByText('kaede-narration').count()).toBe(0)
    await picker
      .getByText(/haru.*v5 Small/)
      .first()
      .waitFor()
    await picker.getByRole('searchbox').fill('no such model')
    await picker.getByText('No matches').waitFor()
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})

describe('the history of one LoRA model', () => {
  it('lists its latest records and acts on nothing that is hidden', async () => {
    const { page, errors, sent } = await open('/generate')
    const recent = page.getByRole('region', { name: 'Recent' })
    const rows = recent.getByRole('listitem')
    expect(await rows.count()).toBe(12)
    await recent.getByRole('combobox', { name: 'Model' }).click()
    await page.getByRole('option', { name: /Generations: 3$/ }).click()
    await page.waitForTimeout(300)
    expect(await rows.count()).toBe(3)

    await recent.getByRole('button', { name: /^All 24/ }).click()
    const dialog = page.getByRole('dialog')
    const listed = dialog.getByRole('listitem')
    expect(await listed.count()).toBe(3)
    // Everything is chosen, then all but three records are hidden again.
    await dialog.getByRole('combobox', { name: 'Model' }).click()
    await page.getByRole('option', { name: 'All models' }).click()
    await dialog.getByRole('checkbox', { name: /all/i }).first().click()
    await dialog.getByRole('button', { name: 'Export 24' }).waitFor()
    await dialog.getByRole('combobox', { name: 'Model' }).click()
    await page.getByRole('option', { name: /Generations: 3$/ }).click()
    await dialog.getByRole('button', { name: 'Export 3' }).waitFor()
    await shot(page, 'history-en-light')
    await expectNothingCut(page, '[role=dialog] footer, [role=dialog]')

    await dialog.getByRole('switch', { name: 'Start of the text in file names' }).click()
    await dialog.getByRole('button', { name: 'Export 3' }).click()
    await page.getByText(/^Exported 3 files/).waitFor()
    expect(sent('/v1/history/export')[0]!.body.record_ids).toHaveLength(3)
    expect(sent('/v1/settings').map(({ body }) => body)).toContainEqual({ export_line_names: true })

    await dialog.getByRole('button', { name: /^Delete 3/ }).click()
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: /^Delete/ })
      .click()
    await page.getByRole('alertdialog').waitFor({ state: 'detached' })
    expect(sent('/v1/history/remove')[0]!.body.record_ids).toHaveLength(3)
    // That LoRA model has no records left, so the others are shown.
    await listed.nth(20).waitFor()
    expect(await listed.count()).toBe(21)
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})

describe('many recordings', () => {
  it('leaves the listed ones out, takes the check texts and marks them as checked', async () => {
    const { page, errors, sent } = await open('/models?model=project:p-yui&step=recordings')
    await stopTraining(page)
    const main = page.getByRole('main')
    const search = main.getByRole('textbox', { name: 'Filter' })
    const all = main.getByRole('checkbox', { name: 'Include all listed recordings in training' })
    await search.fill('yui_000')
    expect(await all.isChecked()).toBe(true)
    await all.click()
    await page.getByText('Recordings excluded from training: 9').waitFor()
    expect(sent('/materials/included')[0]!.body).toMatchObject({ included: false })

    const menu = async (name: RegExp) => {
      await main.getByRole('button', { name: 'More', exact: true }).last().click()
      await page.getByRole('menuitem', { name }).click()
    }
    await main.getByRole('button', { name: 'More', exact: true }).last().click()
    await shot(page, 'recordings-menu-en-light')
    await page.keyboard.press('Escape')
    await menu(/^Use the cross-check transcripts \(2\)/)
    await page.getByRole('alertdialog').getByRole('button', { name: 'Use transcripts' }).click()
    await page.getByText('Texts replaced: 2').waitFor()
    await menu(/^Mark listed recordings as reviewed/)
    await page.getByText(/^Recordings marked as reviewed/).waitFor()
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})

describe('the loaded model', () => {
  it('is shown once something was generated, and unloaded from the title bar', async () => {
    const { page, errors } = await open('/generate')
    await stopTraining(page)
    const status = page.getByRole('button', { name: /^Ready ·/ })
    await status.click()
    expect(await page.getByText('Model loaded').count()).toBe(0)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'Fill in an example' }).click()
    await page.getByRole('button', { name: 'Generate', exact: true }).click()
    await page.getByRole('button', { name: 'Generating, click to stop' }).waitFor()
    await page.getByRole('button', { name: 'Generate', exact: true }).waitFor({ timeout: 20_000 })
    await status.click()
    await page.getByText('Model loaded').waitFor()
    await shot(page, 'loaded-en-light')
    await page.getByRole('button', { name: 'Unload model' }).click()
    await page.getByText('Model loaded').waitFor({ state: 'detached' })
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})

describe('model files', () => {
  it('deletes a transcription model after saying what that frees', async () => {
    const { page, errors, sent } = await open('/settings')
    await page.getByRole('button', { name: 'Delete Whisper large-v3' }).click()
    await page.getByRole('alertdialog').getByText('This frees 3.1 GB', { exact: false }).waitFor()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete files' }).click()
    await page.getByText('Deleted Whisper large-v3, 3.1 GB freed').waitFor()
    await page
      .getByRole('button', { name: 'Delete Whisper large-v3' })
      .waitFor({ state: 'detached' })
    expect(sent('/v1/asr/models/whisper-large-v3')[0]!.method).toBe('DELETE')

    await page.getByRole('combobox', { name: 'Unload the model when idle' }).click()
    await page.getByRole('option', { name: 'After 15 minutes' }).click()
    await page.getByRole('combobox', { name: 'Model variant' }).click()
    await page.getByRole('option', { name: 'INT8 quantized' }).click()
    await page.waitForTimeout(200)
    // The page also reports its language as it opens, before or after requests are recorded.
    const changes = sent('/v1/settings').map(({ body }) => body)
    expect(changes.filter((body) => !('language' in body))).toEqual([
      { unload_after_minutes: 15 },
      { generation_model: 'low_vram' },
    ])
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})
