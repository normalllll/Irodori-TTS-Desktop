import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { chromium, type Browser, type Locator, type Page, type ViewportSize } from 'playwright-core'
import { serveApp } from './harness'
import { expectClearOfTitleStrip } from './shellPage'

const OUTPUT = path.join(import.meta.dir, 'output')
const SMALL = { width: 1280, height: 688 }
const LARGE = { width: 1440, height: 900 }
const MINIMUM = { width: 1024, height: 640 }

let server: ReturnType<typeof serveApp>
let browser: Browser
let page: Page
let errors: Error[] = []

beforeAll(async () => {
  server = serveApp()
  browser = await chromium.launch({ channel: 'msedge' })
}, 60_000)

afterAll(async () => {
  await browser?.close()
  await server?.stop(true)
})

afterEach(async () => {
  expect(errors).toEqual([])
  await page?.close()
})

async function open({
  viewport = SMALL,
  locale = 'zh-CN',
  colorScheme = 'light' as 'light' | 'dark',
  loraModel = 'r-sora-1',
} = {}) {
  page = await browser.newPage({ viewport, locale, colorScheme })
  errors = []
  page.on('pageerror', (error) => errors.push(error))
  await page.goto(new URL(`/generate?loraModel=${loraModel}`, server.url).href)
  await page.getByText('yui_calm_01.wav').waitFor()
}

const main = () => page.locator('main')
const editor = () => page.locator('.cm-content')
const button = (name: string) => main().getByRole('button', { name, exact: true })
const output = () => page.getByRole('region', { name: '输出' })
const dialog = () => page.getByRole('dialog')
const stopButton = () => button('生成中，点击停止')

/** Settings reach the page a moment after a click that changes them. */
async function waitForValue(field: Locator, value: string) {
  const handle = (await field.elementHandle())!
  await page.waitForFunction(
    ([element, expected]) => (element as HTMLInputElement).value === expected,
    [handle, value] as const,
  )
}

async function setText(text: string) {
  await button('清空').click()
  await editor().click()
  await page.keyboard.insertText(text)
  await page.keyboard.press('Escape')
}

async function recordCount(count: number) {
  await button(`全部 ${count} 条`).waitFor()
}

describe('generating', () => {
  it('shows the steps, puts the result in the output and exports it', async () => {
    await open()
    await recordCount(24)
    await setText('こんにちは。')
    await button('生成').click()
    await stopButton().waitFor()
    await main().getByText('正在加载模型').waitFor()
    // The ring counts the steps.
    await stopButton().getByText(/^\d+$/).waitFor()
    await button('生成').waitFor({ timeout: 20_000 })
    await recordCount(25)
    await output().getByText('/ 0:01.0').waitFor()

    await output().getByRole('button', { name: '导出 WAV' }).click()
    expect(await output().getByRole('status').innerText()).toBe('已导出到 C:\\Mock\\export.wav')

    await output().getByRole('radio', { name: '候选 2' }).click()
    await output().getByText('/ 0:01.4').waitFor()
  }, 90_000)

  it('stops a run when the button is clicked again', async () => {
    await open()
    await setText('こんにちは。')
    await button('生成').click()
    await stopButton().getByText(/^\d+$/).waitFor()
    await stopButton().click()
    await button('生成').waitFor()
    await recordCount(24)
  }, 60_000)

  it('says why a run failed beside the button', async () => {
    await open()
    await setText('失敗するテキスト')
    await button('生成').click()
    await main().getByRole('alert').getByText('CUDA out of memory.').waitFor({ timeout: 20_000 })
  }, 60_000)

  it('starts with Ctrl+Enter without adding a line', async () => {
    await open()
    await setText('こんにちは。')
    await page.keyboard.press('Control+Enter')
    await stopButton().waitFor()
    expect(await page.locator('.cm-content .cm-line').count()).toBe(1)
  }, 60_000)

  it('does not start while the text is empty or has an error', async () => {
    await open()
    await button('清空').click()
    expect(await button('生成').isDisabled()).toBe(true)
    await setText('<slow>あ')
    await page.getByRole('list', { name: '问题' }).waitFor()
    expect(await button('生成').isDisabled()).toBe(true)
  }, 60_000)
})

describe('the voice and its source', () => {
  it('chooses a model from the title row', async () => {
    await open()
    await button('选择模型').click()
    const picker = page.getByRole('dialog', { name: '选择模型' })
    expect(await picker.getByRole('group', { name: '本机训练的 LoRA 模型' }).count()).toBe(1)
    await picker
      .getByRole('group', { name: '导入的 LoRA 模型' })
      .getByText('kaede-narration')
      .click()
    await button('选择模型').getByText('kaede-narration').waitFor()
  }, 60_000)

  it('keeps the references while a caption is used instead', async () => {
    await open()
    await main().getByRole('radio', { name: '声音描述' }).click()
    await button('低沉男声').click()
    const caption = main().getByRole('textbox', { name: '声音描述' }).first()
    await waitForValue(caption, '低く落ち着いた男性の声')
    // Typing in the middle of the text leaves the cursor where it is.
    await caption.press('Home')
    await caption.pressSequentially('若い')
    await waitForValue(caption, '若い低く落ち着いた男性の声')
    await main().getByRole('slider', { name: '声音描述' }).waitFor()
    expect(await page.getByText('yui_calm_01.wav').count()).toBe(0)

    await main().getByRole('radio', { name: '参考音频' }).click()
    await main().getByRole('slider', { name: '说话人' }).waitFor()
    await button('选择文件').click()
    await page.getByText('sample_02.wav').waitFor()
    expect(await main().getByRole('list', { name: '参考音频' }).getByRole('listitem').count()).toBe(
      4,
    )
    await button('移除 sample_01.wav').click()
    expect(await page.getByText('sample_01.wav').count()).toBe(0)
  }, 60_000)

  it('does not generate with a missing reference', async () => {
    await open()
    await button('选择模型').click()
    await page.getByRole('dialog', { name: '选择模型' }).getByText('Run 1').click()
    await main().getByText('文件缺失').waitFor()
    await setText('こんにちは。')
    expect(await button('生成').isDisabled()).toBe(true)
    expect(await main().getByRole('alert').innerText()).toBe('部分参考音频已缺失，请移除后再生成。')
  }, 60_000)
})

describe('the history', () => {
  it('filters and fills a record back into every input', async () => {
    await open()
    await button('选择模型').click()
    await page.getByRole('dialog', { name: '选择模型' }).getByText('kaede-narration').click()
    await button('全部 24 条').click()
    await dialog().getByRole('textbox', { name: '按文本或模型筛选' }).fill('雪')
    const rows = dialog().getByRole('listitem')
    expect(await rows.count()).toBe(1)
    await rows.getByRole('button', { name: '复用参数' }).click()
    await dialog().waitFor({ state: 'detached' })

    await button('选择模型').getByText('sora').waitFor()
    await page.locator('.cm-content .cm-tag-chip').waitFor()
    expect(await editor().innerText()).toContain('その夜、町には雪が降りはじめた。')
    await waitForValue(main().getByRole('textbox', { name: '随机种子（Seed）' }), '1001')
    await waitForValue(main().getByRole('textbox', { name: '风格描述 可选' }), '')
  }, 90_000)

  it('deletes a record after asking, and generates one again', async () => {
    await open()
    await button('全部 24 条').click()
    await dialog().getByRole('listitem').nth(1).getByRole('button', { name: '删除' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: '删除' }).click()
    await page.getByRole('alertdialog').waitFor({ state: 'detached' })
    await dialog().getByRole('listitem').nth(23).waitFor({ state: 'detached' })
    expect(await dialog().getByRole('listitem').count()).toBe(23)

    await dialog().getByRole('listitem').first().getByRole('button', { name: '重新生成' }).click()
    await stopButton().waitFor()
    await button('生成').waitFor({ timeout: 20_000 })
    await recordCount(24)
  }, 90_000)
})

describe('batch generation', () => {
  it('reads pasted lines, runs them and exports the results', async () => {
    await open()
    await button('批量生成').click()
    await dialog().getByRole('textbox', { name: '批量文本' }).fill('一つ目\n二つ目\n三つ目')
    await dialog().getByText('共 3 条').waitFor()
    await dialog().getByRole('button', { name: '开始' }).click()
    await dialog().getByText('第 1 / 3 条').waitFor()
    await dialog().getByText('已完成 3 条').waitFor({ timeout: 20_000 })
    await page.screenshot({ path: path.join(OUTPUT, 'generate-batch-zh-CN-light.png') })
    await dialog().getByRole('button', { name: '导出结果' }).click()
    await dialog().getByText('已导出 3 个文件到 C:\\Mock\\Folder').waitFor()
  }, 90_000)

  it('shows every problem of an imported file and does not start', async () => {
    await open({ viewport: MINIMUM })
    await button('批量生成').click()
    await dialog().getByRole('button', { name: '导入文件' }).click()
    await dialog().getByText('已导入 sample_01.txt').waitFor()
    await dialog().getByText('共 4 条，2 条有问题').waitFor()
    await dialog().getByText('文件名重复').waitFor()
    await dialog().getByText('文本为空').waitFor()
    expect(await dialog().getByRole('button', { name: '开始' }).isDisabled()).toBe(true)
    expect(await dialog().evaluate((box) => box.scrollWidth - box.clientWidth)).toBe(0)
    await page.screenshot({ path: path.join(OUTPUT, 'generate-batch-problems-zh-CN-light.png') })
  }, 60_000)
})

/** No sideways scrolling, no page scrolling, and the generate button in view. */
async function expectFits(viewport: ViewportSize, generate: string) {
  const sizes = await page.evaluate(() => {
    const root = document.documentElement
    const content = document.querySelector('main')!
    const aside = content.querySelector('aside')!
    return {
      width: root.scrollWidth,
      height: root.scrollHeight,
      mainX: content.scrollWidth - content.clientWidth,
      mainY: content.scrollHeight - content.clientHeight,
      asideX: aside.scrollWidth - aside.clientWidth,
    }
  })
  expect(sizes.width).toBeLessThanOrEqual(viewport.width)
  expect(sizes.height).toBeLessThanOrEqual(viewport.height)
  expect({ ...sizes, width: 0, height: 0 }).toEqual({
    width: 0,
    height: 0,
    mainX: 0,
    mainY: 0,
    asideX: 0,
  })
  const box = (await button(generate).boundingBox())!
  const footer = (await main().locator('section').first().boundingBox())!
  expect(box.y + box.height).toBeLessThanOrEqual(footer.y + footer.height)
  expect(box.x + box.width).toBeLessThanOrEqual(footer.x + footer.width)
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height)
}

/** How far the right column and its two upper cards scroll, and the recent rows in view. */
const column = () =>
  main()
    .locator('aside')
    .evaluate((aside) => {
      const hidden = (element: Element) => element.scrollHeight - element.clientHeight
      const card = (id: string) => aside.querySelector(`[aria-labelledby=${id}]`)!
      const list = card('generate-recent').querySelector('ul')!
      const bounds = list.getBoundingClientRect()
      return {
        column: hidden(aside),
        source: hidden(card('generate-source')),
        guidance: hidden(card('generate-guidance').lastElementChild!),
        rows: [...list.children].filter((row) => {
          const box = row.getBoundingClientRect()
          return box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1
        }).length,
      }
    })

describe('the right column', () => {
  for (const locale of ['zh-CN', 'en'] as const) {
    for (const viewport of [SMALL, LARGE]) {
      it(`shows all of itself in ${locale} at ${viewport.width}×${viewport.height}`, async () => {
        await open({ viewport, locale })
        await page.waitForTimeout(500)
        const { rows, ...hidden } = await column()
        expect(hidden).toEqual({ column: 0, source: 0, guidance: 0 })
        expect(rows).toBeGreaterThanOrEqual(3)
        await expectClearOfTitleStrip(page)
      }, 60_000)
    }
  }

  it('keeps three recent rows when a card has more than fits', async () => {
    await open()
    await button('选择文件').click()
    await page.getByText('sample_02.wav').waitFor()
    await button('更多').click()
    await page.waitForTimeout(500)
    // The rows that were asked for are in view, not below the fold of their card.
    const rows = (await main().getByRole('switch').boundingBox())!
    const card = (await main().locator('[aria-labelledby=generate-guidance]').boundingBox())!
    expect(rows.y + rows.height).toBeLessThanOrEqual(card.y + card.height)
    for (const mode of ['参考音频', '声音描述']) {
      await main().getByRole('radio', { name: mode }).click()
      await page.waitForTimeout(500)
      const now = await column()
      expect(now.column).toBe(0)
      expect(now.rows).toBeGreaterThanOrEqual(3)
    }
    await page.screenshot({ path: path.join(OUTPUT, 'generate-column-more-zh-CN.png') })
  }, 60_000)

  it('keeps the recent card in view in the smallest window', async () => {
    await open({ viewport: MINIMUM })
    const heading = (await main().getByRole('heading', { name: '最近生成' }).boundingBox())!
    const aside = (await main().locator('aside').boundingBox())!
    expect(heading.y + heading.height).toBeLessThanOrEqual(aside.y + aside.height)
    expect((await column()).rows).toBeGreaterThanOrEqual(3)
  }, 60_000)
})

describe('layout', () => {
  // Three problems and a selection: the editor card at its fullest.
  const CROWDED = '<slow>大丈夫だよ。\n<fast>ゆっくりでいいから。\n<soft>話してみて。'

  for (const viewport of [SMALL, MINIMUM]) {
    it(`fits ${viewport.width}×${viewport.height} with problems listed`, async () => {
      await open({ viewport })
      await setText(CROWDED)
      await page.getByRole('list', { name: '问题' }).waitFor()
      await page.keyboard.press('Shift+Home')
      await page.waitForTimeout(500)
      await expectFits(viewport, '生成')
      // The status line keeps its view switch.
      const raw = (await button('源文本').boundingBox())!
      const card = (await main().locator('section').first().boundingBox())!
      expect(raw.x + raw.width).toBeLessThanOrEqual(card.x + card.width)
      await page.screenshot({
        path: path.join(OUTPUT, `generate-crowded-zh-CN-${viewport.width}.png`),
      })
    }, 60_000)
  }

  for (const locale of ['zh-CN', 'en'] as const) {
    for (const scheme of ['light', 'dark'] as const) {
      for (const viewport of [SMALL, LARGE]) {
        const name = `generate-${locale}-${scheme}-${viewport.width}x${viewport.height}`
        it(`saves ${name}`, async () => {
          await open({ viewport, locale, colorScheme: scheme })
          const labels =
            locale === 'en'
              ? { example: 'Fill in an example', generate: 'Generate', output: 'Output' }
              : { example: '填入示例', generate: '生成', output: '输出' }
          await button(labels.example).click()
          await page.getByRole('region', { name: labels.output }).getByText('/ 0:11.4').waitFor()
          await page.waitForTimeout(800)
          await expectFits(viewport, labels.generate)
          await page.screenshot({ path: path.join(OUTPUT, `${name}.png`) })
        }, 60_000)
      }
    }
  }

  it('saves the history dialog and a running generation', async () => {
    await open({ viewport: SMALL, locale: 'en', colorScheme: 'dark' })
    await button('All 24').click()
    await dialog().getByRole('listitem').first().waitFor()
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(OUTPUT, 'generate-history-en-dark.png') })
    await page.keyboard.press('Escape')
    await dialog().waitFor({ state: 'detached' })
    await button('Fill in an example').click()
    await button('Generate').click()
    await button('Generating, click to stop').getByText(/^\d+$/).waitFor()
    await page.screenshot({ path: path.join(OUTPUT, 'generate-running-en-dark.png') })
  }, 60_000)
})
