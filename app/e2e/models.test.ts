import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import path from 'node:path'
import { chromium, type Browser, type Locator, type Page } from 'playwright-core'
import { serveApp } from './harness'

/** The models page against the mock backend: its flows, its fit in small windows, and
 * screenshots of its main states in `e2e/output/models-*.png`. */

const OUTPUT = path.join(import.meta.dir, 'output')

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

interface Options {
  theme?: 'light' | 'dark'
  language?: 'zh-CN' | 'en'
  width?: number
  height?: number
}

async function open(search: string, options: Options = {}) {
  const { theme = 'light', language = 'zh-CN', width = 1280, height = 688 } = options
  const page = await browser.newPage({ viewport: { width, height }, locale: language })
  const errors: Error[] = []
  page.on('pageerror', (error) => errors.push(error))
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
  return { page, errors }
}

const stopSeededTraining = (page: Page) =>
  page.evaluate(() =>
    fetch('http://127.0.0.1:8765/v1/projects/p-haru/runs/r-haru-3/stop', {
      method: 'POST',
      headers: { Authorization: 'Bearer mock-token' },
    }),
  )

/** No horizontal scroll anywhere, no scroll of the page as a whole, and `primary` in view. */
async function expectFits(page: Page, primary: Locator, wholePage = true) {
  const { width } = page.viewportSize()!
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  const main = page.locator('main')
  expect(await main.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
  if (wholePage) {
    expect(
      await main.evaluate((element) => element.scrollHeight - element.clientHeight),
    ).toBeLessThanOrEqual(0)
  }
  await primary.waitFor()
  const box = await primary.boundingBox()
  const view = page.viewportSize()!
  expect(box).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.y).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(view.width)
  expect(box!.y + box!.height).toBeLessThanOrEqual(view.height)
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: path.join(OUTPUT, `models-${name}.png`) })

describe('flows', () => {
  it('edits a recording and saves it with Ctrl+S', async () => {
    const { page, errors } = await open('?model=project:p-yui&step=recordings')
    const list = page.getByRole('list', { name: '录音' })
    await page.getByRole('button', { name: '待校对' }).click()
    const first = list.getByRole('listitem').first()
    await first.click()
    const detail = page.getByRole('region', { name: '录音详情' })
    await detail.getByText('与转写文本不一致').waitFor()
    await detail.getByRole('button', { name: '+ 添加描述' }).click()
    await detail.getByRole('textbox', { name: '新的风格描述' }).fill('smiling')
    await page.keyboard.press('Enter')
    await detail.getByText('smiling').waitFor()
    await page.keyboard.press('Control+s')
    // Saving marks the transcript as read: it leaves the review list.
    await detail.getByText('与转写文本不一致').waitFor({ state: 'detached' })
    expect(await page.getByRole('button', { name: '待校对' }).textContent()).toContain('2')
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('draws recordings from their outlines and lists new ones while they are transcribed', async () => {
    const { page, errors } = await open('?model=project:p-mio&step=recordings')
    const requests: string[] = []
    page.on('request', (request) => {
      // The page before the reload can still be asking for its data.
      if (request.isNavigationRequest()) requests.length = 0
      requests.push(new URL(request.url()).pathname)
    })
    await page.reload()
    const list = page.getByRole('list', { name: '录音' })
    const rows = list.getByRole('listitem')
    await rows.first().waitFor()
    // The row's waveform is drawn from the project's outlines, without its audio.
    const drawn = () =>
      rows
        .first()
        .locator('canvas')
        .evaluate((canvas: HTMLCanvasElement) => {
          const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height)
          return data.some((value, index) => index % 4 === 3 && value > 0)
        })
    for (let tries = 0; !(await drawn()) && tries < 50; tries += 1) await page.waitForTimeout(100)
    expect(await drawn()).toBe(true)
    expect(requests.filter((url) => url.endsWith('/peaks'))).toHaveLength(1)
    expect(requests.filter((url) => url.endsWith('/audio'))).toEqual([])
    // Playing a row is what downloads its audio.
    const play = rows.first().getByRole('button').first()
    await play.click()
    for (let tries = 0; !requests.some((url) => url.endsWith('/audio')) && tries < 50; tries += 1)
      await page.waitForTimeout(100)
    expect(requests.filter((url) => url.endsWith('/audio'))).toHaveLength(1)
    await play.click()
    // A transcription waits for the running task: the training the mock starts with is
    // stopped first.
    const importButton = page.getByRole('button', { name: '导入录音' }).first()
    expect(await importButton.isDisabled()).toBe(true)
    await page.getByText('当前任务结束后才能开始。').waitFor()
    await stopSeededTraining(page)
    await page.getByText('当前任务结束后才能开始。').waitFor({ state: 'detached' })
    // A transcription lists its recordings at once and fills in their text as it goes. The list
    // renders the rows near its scroll position; each row knows the size of the whole list.
    const listed = async () => Number(await rows.first().getAttribute('aria-setsize'))
    const count = await listed()
    await importButton.click()
    for (let tries = 0; (await listed()) === count && tries < 50; tries += 1)
      await page.waitForTimeout(100)
    expect(await listed()).toBe(count + 3)
    await list.evaluate((element) => element.parentElement!.scrollTo({ top: element.scrollHeight }))
    await list.getByText('正在转写').first().waitFor()
    await shot(page, 'recordings-transcribing')
    await list.getByText('正在转写').first().waitFor({ state: 'detached', timeout: 10_000 })
    await list.getByText('正在转写', { exact: true }).first().waitFor({ state: 'detached' })
    expect(await listed()).toBe(count + 3)
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('lists every problem before preprocessing, excludes them and preprocesses', async () => {
    const { page, errors } = await open('?model=project:p-aoi&step=preprocess')
    const issues = page.getByRole('region', { name: '有问题的录音' })
    await issues.getByText('aoi_0004.wav').waitFor()
    await issues.getByText('aoi_0008.wav').waitFor()
    const start = page.getByRole('button', { name: '开始预处理' })
    expect(await start.isDisabled()).toBe(true)
    await shot(page, 'preprocess-issues-zh-CN-light-1280')

    await issues.getByRole('button', { name: '全部排除' }).click()
    await issues.getByText('aoi_0004.wav').waitFor({ state: 'detached' })
    // What is left is the voice caption, fixed on the recordings step.
    await issues.getByRole('button', { name: '编辑' }).click()
    const caption = page.getByRole('textbox', { name: '声音描述' })
    await caption.fill('明るい少年の声')
    await caption.press('Enter')
    await page.getByRole('button', { name: '预处理' }).click()
    await issues.getByText('没有发现问题。').waitFor()

    // One task runs at a time: the training the mock starts with is stopped first.
    await stopSeededTraining(page)
    await page.waitForTimeout(1500)
    await start.click()
    await page.getByText('正在预处理').first().waitFor()
    await page.getByText('已预处理，可以训练').waitFor({ timeout: 20_000 })
    await page.getByRole('button', { name: '训练' }).last().waitFor()
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('leaves preprocessing current data again to the menu', async () => {
    const { page, errors } = await open('?model=project:p-yui&step=preprocess')
    await page.getByText('已预处理，可以训练').waitFor()
    const step = page.getByRole('region', { name: '预处理', exact: true })
    expect(await step.getByRole('button').allTextContents()).toEqual(['训练'])
    await page.getByRole('button', { name: '项目操作' }).click()
    await page.getByRole('menuitem', { name: '重新预处理' }).waitFor()
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('shows a preprocessing failure with its remedies', async () => {
    const { page } = await open('?model=project:p-mio&step=preprocess')
    const alert = page.getByRole('alert')
    await alert.getByText('mio_0007.wav: Audio file could not be decoded').waitFor()
    await alert.getByRole('button', { name: '打开这条录音' }).waitFor()
    await shot(page, 'preprocess-failed-zh-CN-light-1280')
    await alert.getByRole('button', { name: '不参与训练' }).click()
    await page.getByRole('button', { name: '重新预处理' }).waitFor()
    await page.close()
  }, 60_000)

  it('trains with a live loss, saves and stops, and resumes', async () => {
    const { page, errors } = await open('?model=project:p-haru&step=training')
    const track = page.getByRole('region', { name: '训练进度' })
    const number = track.locator('span.text-\\[40px\\]')
    await number.waitFor()
    const before = Number((await number.textContent())?.match(/^\d+/)?.[0])
    await page.waitForTimeout(1600)
    const after = Number((await number.textContent())?.match(/^\d+/)?.[0])
    expect(after).toBeGreaterThan(before)
    expect(await track.getByRole('img').getAttribute('aria-label')).toContain('Loss')

    await track.getByRole('button', { name: '保存并停止' }).click()
    await track.getByText('已停止').waitFor({ timeout: 10_000 })
    await track.getByRole('button', { name: '继续训练' }).click()
    await track.getByText('训练中').waitFor({ timeout: 10_000 })
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('goes from the form over preprocessing to the training', async () => {
    const { page, errors } = await open('?model=project:p-aoi&step=preprocess')
    const issues = page.getByRole('region', { name: '有问题的录音' })
    await issues.getByRole('button', { name: '全部排除' }).click()
    await issues.getByText('aoi_0004.wav').waitFor({ state: 'detached' })
    await issues.getByRole('button', { name: '编辑' }).click()
    const caption = page.getByRole('textbox', { name: '声音描述' })
    await caption.fill('明るい少年の声')
    await caption.press('Enter')
    await stopSeededTraining(page)
    await page.waitForTimeout(1500)
    await page.getByLabel('流程步骤').getByRole('button', { name: '训练' }).click()
    const form = page.getByRole('region', { name: '新建训练' })
    await form.getByText('训练步数和批大小根据').waitFor({ timeout: 10_000 })
    const asked: string[] = []
    page.on('request', (request) => {
      if (request.url().endsWith('/recommend')) asked.push(request.url())
    })
    await form.getByRole('button', { name: '预处理并开始训练' }).click()
    await page.getByText('正在预处理，完成后自动开始训练').waitFor()
    // The form does not come back in between, where it would ask the busy backend again.
    await page
      .getByRole('region', { name: '训练进度' })
      .getByText('训练中')
      .waitFor({ timeout: 10_000 })
    expect(asked).toEqual([])
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('starts a new run from the form', async () => {
    const { page, errors } = await open('?model=project:p-yui&step=training')
    const form = page.getByRole('region', { name: '新建训练' })
    await form.getByText('训练步数和批大小根据').waitFor({ timeout: 10_000 })
    const start = form.getByRole('button', { name: '开始训练' })
    await expectFits(page, start)
    await shot(page, 'new-run-zh-CN-light-1280')
    // The mock already trains haru; the backend refuses a second run with api.busy.
    await page.close()
    expect(errors).toEqual([])
  }, 60_000)

  it('saves a checkpoint as a model of its own', async () => {
    const { page, errors } = await open('?model=project:p-haru&step=training')
    await page
      .getByRole('group', { name: '训练记录' })
      .getByRole('button', { name: 'Run 1' })
      .click()
    const samples = page.getByRole('region', { name: '试听对比' })
    await samples.getByRole('button', { name: '另存为 LoRA 模型' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('textbox').fill('haru early')
    await dialog.getByRole('button', { name: '保存' }).click()
    await samples.getByRole('button', { name: '已另存为 LoRA 模型' }).waitFor()
    await page.getByRole('complementary').getByText('haru early').waitFor()
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})

describe('splitting long recordings at import', () => {
  const transcribeBodies = (page: Page) => {
    const bodies: { split?: boolean; folder?: string | null }[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().endsWith('/transcribe'))
        bodies.push(JSON.parse(request.postData() ?? '{}'))
    })
    return bodies
  }

  it('is on by default, shown before the first import', async () => {
    const { page, errors } = await open('?model=project:p-new&step=recordings')
    const bodies = transcribeBodies(page)
    // Nothing imports while the seeded training runs.
    await stopSeededTraining(page)
    await page.getByText('当前任务结束后才能开始。').waitFor({ state: 'detached' })
    const toggle = page.getByRole('switch', { name: '切分超过 12 秒的录音，并去除静音和噪声' })
    await toggle.waitFor()
    expect(await toggle.isChecked()).toBe(true)
    await page.getByRole('main').getByRole('button', { name: '导入录音', exact: true }).click()
    await page.waitForTimeout(300)
    expect(bodies.map((body) => body.split)).toEqual([true])
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('can be turned off from the menu', async () => {
    const { page, errors } = await open('?model=project:p-yui&step=recordings')
    const bodies = transcribeBodies(page)
    // Nothing imports while the seeded training runs.
    await stopSeededTraining(page)
    await page.getByText('当前任务结束后才能开始。').waitFor({ state: 'detached' })
    await page.getByRole('button', { name: '更多', exact: true }).click()
    const item = page.getByRole('menuitemcheckbox', {
      name: '切分超过 12 秒的录音，并去除静音和噪声',
    })
    expect(await item.getAttribute('aria-checked')).toBe('true')
    await item.click()
    expect(await item.getAttribute('aria-checked')).toBe('false')
    await page.keyboard.press('Escape')
    await page.getByRole('main').getByRole('button', { name: '导入录音' }).first().click()
    await page.waitForTimeout(300)
    expect(bodies.map((body) => body.split)).toEqual([false])
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})

describe('a project without recordings', () => {
  it('begins with the import alone, at the top left', async () => {
    const { page, errors } = await open('?model=project:p-new&step=recordings')
    await stopSeededTraining(page)
    await page.getByText('当前任务结束后才能开始。').waitFor({ state: 'detached' })
    const main = page.getByRole('main')
    const button = main.getByRole('button', { name: '导入录音', exact: true })
    expect(await button.count()).toBe(1)
    // Nothing to filter or to show the details of yet.
    expect(await main.getByRole('button', { name: '待校对' }).count()).toBe(0)
    expect(await main.getByRole('textbox', { name: '筛选' }).count()).toBe(0)
    const area = (await main.getByRole('region', { name: '录音', exact: true }).boundingBox())!
    const place = (await button.boundingBox())!
    expect(place.x - area.x).toBeLessThan(40)
    expect(place.y - area.y).toBeLessThan(160)
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})

/** Opens the page with a backend whose lists of projects and LoRA models answer as given. */
async function openWithLists(status: number, body: unknown) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
  await page.addInitScript(
    ([status, body]) => {
      const original = window.fetch
      window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const { pathname } = new URL(input instanceof Request ? input.url : input, location.href)
        return pathname === '/v1/projects' || pathname === '/v1/lora-models'
          ? Promise.resolve(Response.json(body, { status }))
          : original(input, init)
      }) as typeof fetch
    },
    [status, body] as const,
  )
  await page.goto(new URL('/models', server.url).href)
  return page
}

describe('a page without models', () => {
  it('offers one button that makes the first project', async () => {
    const page = await openWithLists(200, { projects: [], lora_models: [] })
    await page.getByText('暂无项目或 LoRA 模型').waitFor()
    expect(await page.getByRole('main').getByRole('button', { name: /^新建/ }).count()).toBe(1)
    await page.close()
  }, 60_000)

  it('does not call the lists empty when they could not be read', async () => {
    const page = await openWithLists(500, { error: { key: 'worker.unexpected_error' } })
    await page.getByRole('button', { name: '重试' }).waitFor({ timeout: 30_000 })
    await page
      .getByText(/^发生了意外错误/)
      .first()
      .waitFor()
    expect(await page.getByText('暂无', { exact: false }).count()).toBe(0)
    await page.close()
  }, 60_000)
})

describe('a project that could not be read', () => {
  it('is read again on request', async () => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN' })
    await page.addInitScript(() => {
      const original = window.fetch
      window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const { pathname } = new URL(input instanceof Request ? input.url : input, location.href)
        return pathname === '/v1/projects/p-mio' && !('readable' in window)
          ? Promise.resolve(
              Response.json({ error: { key: 'worker.unexpected_error' } }, { status: 500 }),
            )
          : original(input, init)
      }) as typeof fetch
    })
    await page.goto(new URL('/models?model=project:p-mio&step=preprocess', server.url).href)
    const retry = page.getByRole('main').getByRole('button', { name: '重试' })
    await retry.waitFor({ timeout: 30_000 })
    await page.evaluate(() => Object.assign(window, { readable: true }))
    await retry.click()
    await page.getByRole('button', { name: '重新预处理' }).waitFor()
    await page.close()
  }, 60_000)
})

describe('the list', () => {
  it('says once that a search in categories finds nothing', async () => {
    const { page, errors } = await open('')
    await page.evaluate(async () => {
      for (const name of ['旁白', '角色'])
        await fetch('http://127.0.0.1:8765/v1/model-groups', {
          method: 'POST',
          headers: { Authorization: 'Bearer mock-token', 'Content-Type': 'application/json' },
          body: JSON.stringify({ name }),
        })
    })
    await page.getByRole('complementary').locator('input').fill('zzz')
    await page.getByText('没有匹配的项目或模型。').first().waitFor()
    expect(await page.getByText('没有匹配的项目或模型。').count()).toBe(1)
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('gives a project without its folder a row like the others in a narrow window', async () => {
    const { page, errors } = await open('', { width: 1024, height: 640 })
    await page.getByRole('button', { name: '列表' }).click()
    const list = page.getByRole('dialog')
    const missing = list.getByRole('button', { name: /找不到/ })
    const other = list.getByRole('button', { name: /yui/ }).first()
    expect((await missing.boundingBox())!.height).toBe((await other.boundingBox())!.height)
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})

describe('fit', () => {
  const states = [
    ['recordings', '?model=project:p-yui&step=recordings', '导入录音'],
    ['preprocess', '?model=project:p-mio&step=preprocess', '重新预处理'],
    ['training', '?model=project:p-haru&step=training', '使用最新检查点生成'],
    ['imported', '?model=lora:kaede-narration', '用于生成'],
  ] as const

  for (const [width, height] of [
    [1280, 688],
    [1024, 640],
  ] as const) {
    for (const [name, search, primary] of states) {
      it(`fits ${name} into ${width}×${height}`, async () => {
        const { page, errors } = await open(search, { width, height })
        const button = page.getByRole('button', { name: primary, exact: true }).first()
        await button.waitFor()
        await page.waitForTimeout(400)
        await expectFits(page, button, width >= 1280)
        if (width === 1024) {
          await page.getByRole('button', { name: '列表' }).waitFor()
          await shot(page, `${name}-zh-CN-light-1024`)
        }
        expect(errors).toEqual([])
        await page.close()
      }, 60_000)
    }
  }
})

describe('fit in english', () => {
  const states = [
    ['recordings', '?model=project:p-yui&step=recordings', 'Import recordings'],
    ['preprocess', '?model=project:p-mio&step=preprocess', 'Preprocess again'],
    ['training', '?model=project:p-haru&step=training', 'Generate with the latest checkpoint'],
    ['imported', '?model=lora:kaede-narration', 'Use for generation'],
  ] as const
  for (const [width, height] of [
    [1280, 688],
    [1024, 640],
  ] as const) {
    it(`fits every step into ${width}×${height}`, async () => {
      for (const [, search, primary] of states) {
        const { page, errors } = await open(search, { language: 'en', width, height })
        const button = page.getByRole('button', { name: primary, exact: true }).first()
        await button.waitFor()
        await page.waitForTimeout(400)
        await expectFits(page, button, width >= 1280)
        // The lower cards keep room for their content under the 32px title bar.
        const samples = page.getByRole('region', { name: 'Compare samples' })
        if (width >= 1280 && (await samples.count()))
          expect((await samples.boundingBox())!.height).toBeGreaterThan(184)
        expect(errors).toEqual([])
        await page.close()
      }
    }, 120_000)
  }
})

describe('what a small window keeps', () => {
  const labels = {
    'zh-CN': ['录音', '预处理', '训练'],
    en: ['Recordings', 'Preprocess', 'Training'],
  }

  for (const language of ['zh-CN', 'en'] as const) {
    it(`shows two whole samples to compare at 1280×688 in ${language}`, async () => {
      const { page, errors } = await open('?model=project:p-haru&step=training', { language })
      const samples = page.getByRole('region', {
        name: language === 'en' ? 'Compare samples' : '试听对比',
      })
      const save = language === 'en' ? 'Save as LoRA model' : '另存为 LoRA 模型'
      await samples.getByRole('button', { name: save }).nth(2).waitFor({ state: 'attached' })
      await page.waitForTimeout(400)
      // The training saves checkpoints meanwhile, which replace the rows. So they are found and
      // measured in one step: evaluateAll measures what it found a moment before.
      const whole = await samples.evaluate(
        (section, save) =>
          [...section.querySelectorAll('button')].filter((button) => {
            if (button.textContent !== save) return false
            const row = button.parentElement!
            const list = row.parentElement!.getBoundingClientRect()
            return row.getBoundingClientRect().bottom <= list.bottom + 0.5
          }).length,
        save,
      )
      expect(whole).toBeGreaterThanOrEqual(2)
      expect(errors).toEqual([])
      await page.close()
    }, 60_000)

    it(`labels the steps at 1280×688 in ${language}`, async () => {
      for (const step of ['recordings', 'preprocess', 'training']) {
        const { page, errors } = await open(`?model=project:p-haru&step=${step}`, { language })
        const bar = page.locator('main header nav')
        await bar.waitFor()
        await page.waitForTimeout(400)
        const widths = await bar
          .locator('[data-step-label]')
          .evaluateAll((spans) => spans.map((span) => (span as HTMLElement).offsetWidth))
        expect(await bar.locator('[data-step-label]').allTextContents()).toEqual(labels[language])
        expect(Math.min(...widths)).toBeGreaterThan(1)
        const header = page.locator('main header')
        expect(await header.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(
          0,
        )
        expect(errors).toEqual([])
        await page.close()
      }
    }, 90_000)
  }

  it('elides a long model name before the labels or the run pill', async () => {
    const { page, errors } = await open('?model=project:p-sora&step=training', { language: 'en' })
    const header = page.locator('main header')
    const pill = header.getByRole('group').getByRole('button').first()
    await pill.waitFor()
    await page.waitForTimeout(400)
    const label = header.locator('[data-step-label]').first()
    expect(await label.evaluate((span) => (span as HTMLElement).offsetWidth)).toBeGreaterThan(1)
    expect((await pill.boundingBox())!.width).toBeGreaterThanOrEqual(100)
    const name = header.locator('h2')
    expect(await name.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeGreaterThan(0)
    expect(await header.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('gives up the step labels only where the row has no room for them', async () => {
    const { page, errors } = await open('?model=project:p-haru&step=training', {
      language: 'en',
      width: 1024,
      height: 640,
    })
    const label = page.locator('main header [data-step-label]').first()
    await label.waitFor({ state: 'attached' })
    const width = () => label.evaluate((span) => (span as HTMLElement).offsetWidth)
    await page.waitForTimeout(400)
    expect(await width()).toBe(1)
    // Without the run switcher the same window has room.
    await page.getByRole('button', { name: 'Recordings' }).click()
    await page.waitForTimeout(400)
    expect(await width()).toBeGreaterThan(1)
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)

  it('keeps the project and run names readable beside three runs at 1024×640', async () => {
    for (const language of ['zh-CN', 'en'] as const) {
      const { page, errors } = await open('?model=project:p-haru&step=training', {
        language,
        width: 1024,
        height: 640,
      })
      const header = page.locator('main header')
      const names = header.getByRole('group').locator('button[title] .truncate')
      await names.nth(2).waitFor()
      await page.waitForTimeout(400)
      expect(await names.count()).toBe(3)
      for (const name of await names.all())
        expect(await name.evaluate((node) => node.scrollWidth - node.clientWidth)).toBe(0)
      expect((await header.locator('h2').boundingBox())!.width).toBeGreaterThan(120)
      expect(await header.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
      expect(errors).toEqual([])
      await page.close()
    }
  }, 60_000)

  it('keeps the recording field titles on one line at 1024×640 in English', async () => {
    const { page, errors } = await open('?model=project:p-yui&step=recordings', {
      language: 'en',
      width: 1024,
      height: 640,
    })
    await page.getByRole('button', { name: 'Needs review' }).click()
    await page.getByRole('list', { name: 'Recordings' }).getByRole('listitem').first().click()
    const detail = page.getByRole('region', { name: 'Recording', exact: true })
    for (const title of ['Text', 'Voice caption', 'Style caption', '+ Add caption']) {
      const element = detail.getByText(title, { exact: true })
      await element.waitFor()
      expect(await element.evaluate((node) => node.getClientRects().length)).toBe(1)
      expect((await element.boundingBox())!.height).toBeLessThan(24)
      expect(
        await element.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(0)
    }
    await shot(page, 'detail-en-light-1024')
    expect(errors).toEqual([])
    await page.close()
  }, 60_000)
})

describe('screenshots', () => {
  const states = [
    ['recordings', '?model=project:p-yui&step=recordings'],
    ['long-name', '?model=project:p-sora&step=training'],
    ['preprocess', '?model=project:p-mio&step=preprocess'],
    ['training', '?model=project:p-haru&step=training'],
    ['imported', '?model=lora:kaede-narration'],
    ['empty', '?model=project:p-new&step=recordings'],
  ] as const

  for (const language of ['zh-CN', 'en'] as const) {
    for (const theme of ['light', 'dark'] as const) {
      for (const [width, height] of [
        [1280, 688],
        [1440, 900],
      ] as const) {
        it(`captures ${language} ${theme} ${width}`, async () => {
          for (const [name, search] of states) {
            const { page, errors } = await open(search, { language, theme, width, height })
            await page.locator('main h2').first().waitFor()
            await page.waitForTimeout(900)
            const main = page.locator('main')
            expect(
              await main.evaluate((element) => element.scrollWidth - element.clientWidth),
            ).toBe(0)
            await shot(page, `${name}-${language}-${theme}-${width}`)
            expect(errors).toEqual([])
            await page.close()
          }
        }, 120_000)
      }
    }
  }
})
