import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'bun:test'
import { chromium, type Browser, type Page, type ViewportSize } from 'playwright-core'
import { serveApp } from './harness'

const OUTPUT = path.join(import.meta.dir, 'output')
const EXAMPLE = [
  '[gentle, reassuring]大丈夫だよ。[soft inhalation]ゆっくりでいいから、話してみて。',
  '<slow>今日はもう、何も心配しなくていいの。</slow>[pause]',
  '[playful, teasing]ほら、ちゃんとこっち見て',
].join('\n')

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

async function openGenerate(
  viewport: ViewportSize = { width: 1280, height: 688 },
  colorScheme: 'light' | 'dark' = 'light',
) {
  page = await browser.newPage({ viewport, locale: 'zh-CN', colorScheme })
  errors = []
  page.on('pageerror', (error) => errors.push(error))
  await page.goto(new URL('/generate', server.url).href)
  await page.locator('.cm-content').waitFor()
}

const editor = () => page.locator('.cm-content')
const chips = () => page.locator('.cm-content .cm-tag-chip')

/** Replaces the text as if it were pasted, which opens no completion. */
async function setText(text: string) {
  await page.getByRole('button', { name: '清空' }).click()
  await editor().click()
  await page.keyboard.insertText(text)
  await page.keyboard.press('Escape')
}

/** The stored text, read from the raw view, which shows it unchanged. */
async function rawText(): Promise<string> {
  const group = page.getByRole('group', { name: '显示方式' })
  await group.getByRole('button', { name: '源文本' }).click()
  const lines = await page.locator('.cm-content .cm-line').allInnerTexts()
  await group.getByRole('button', { name: '标签' }).click()
  return lines.map((line) => line.replace(/\n$/, '')).join('\n')
}

async function waitForCheck() {
  await page.waitForTimeout(450)
}

/** Composes 日本 through the browser's IME events, as a Japanese input method does. */
async function compose() {
  const session = await page.context().newCDPSession(page)
  for (const text of ['に', 'にほ', 'にほん', '日本']) {
    await session.send('Input.imeSetComposition', {
      text,
      selectionStart: text.length,
      selectionEnd: text.length,
    })
  }
  await session.send('Input.insertText', { text: '日本' })
  await session.detach()
}

describe('the tag editor', () => {
  it('completes a tag after [ and shows it as a chip', async () => {
    await openGenerate()
    await editor().click()
    await page.keyboard.insertText('こんにちは')
    await page.keyboard.type('[gentle')
    const list = page.locator('.cm-tag-completion')
    await list.waitFor()
    expect(await list.locator('li[aria-selected] .cm-completionLabel').innerText()).toBe('gentle')
    // The list ignores Enter for a moment after it opens, so a fast typist cannot pick by accident.
    await page.waitForTimeout(150)
    await page.keyboard.press('Enter')
    expect(await chips().allInnerTexts()).toEqual(['温和'])
    await page.keyboard.insertText('。')
    expect(await rawText()).toBe('こんにちは[gentle]。')
  }, 60_000)

  it('keeps the typed text when Escape closes the list', async () => {
    await openGenerate()
    await editor().click()
    await page.keyboard.type('[cal')
    await page.locator('.cm-tag-completion').waitFor()
    await page.keyboard.press('Escape')
    expect(await page.locator('.cm-tag-completion').count()).toBe(0)
    expect(await rawText()).toBe('[cal')
  }, 60_000)

  it('removes a whole chip with Backspace', async () => {
    await openGenerate()
    await setText('あ[gentle, reassuring]')
    expect(await chips().count()).toBe(1)
    await page.keyboard.press('Backspace')
    expect(await chips().count()).toBe(0)
    expect(await rawText()).toBe('あ')
  }, 60_000)

  it('wraps the selection in a scope', async () => {
    await openGenerate()
    await setText('ほら、ちゃんとこっち見て')
    for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft')
    expect(await page.getByText('为选中的 5 个字符添加：').count()).toBe(1)
    await page.getByRole('button', { name: '为选中的文本添加“放慢”' }).click()
    expect(await page.locator('.cm-scope-label').allInnerTexts()).toEqual(['放慢'])
    expect(await rawText()).toBe('ほら、ちゃんと<slow>こっち見て</slow>')
  }, 60_000)

  it('switches between tags and the raw text', async () => {
    await openGenerate()
    await page.getByRole('button', { name: '填入示例' }).click()
    expect(await chips().count()).toBe(4)
    await page.getByRole('button', { name: '源文本' }).click()
    expect(await chips().count()).toBe(0)
    expect(await page.locator('.cm-content .cm-raw-scope').first().innerText()).toBe('<slow>')
    await page.getByRole('button', { name: '标签' }).click()
    expect(await chips().count()).toBe(4)
    expect(await rawText()).toBe(EXAMPLE)
  }, 60_000)

  it('mends an issue with its fix button', async () => {
    await openGenerate()
    await setText('<slow>あいう')
    await waitForCheck()
    const problems = page.getByRole('list', { name: '问题' })
    expect(await problems.locator('li').allInnerTexts()).toEqual([
      expect.stringContaining('“放慢”缺少结束标签'),
    ])
    await expect(
      page.getByRole('button', { name: '生成', exact: true }).isDisabled(),
    ).resolves.toBe(true)
    await problems.getByRole('button', { name: '在句尾结束' }).click()
    await waitForCheck()
    expect(await problems.count()).toBe(0)
    expect(await page.getByText('没有问题').count()).toBe(1)
    expect(await rawText()).toBe('<slow>あいう</slow>')
    await expect(
      page.getByRole('button', { name: '生成', exact: true }).isDisabled(),
    ).resolves.toBe(false)
  }, 60_000)

  it('turns a phrase written as a scope into a tag', async () => {
    await openGenerate()
    await setText('<angry>やめて')
    await waitForCheck()
    const problems = page.getByRole('list', { name: '问题' })
    expect(await problems.innerText()).toContain('<angry> 不是受支持的范围标签，会被读出来')
    await problems.getByRole('button', { name: '改为语气“生气”' }).click()
    expect(await rawText()).toBe('[angry]やめて')
  }, 60_000)

  it('opens a card on a chip and swaps the phrase', async () => {
    await openGenerate()
    await setText('[playful, teasing]もう')
    await chips().first().click()
    const card = page.locator('[role="dialog"]')
    await card.waitFor()
    expect(await card.innerText()).toContain('[playful, teasing]')
    await card.locator('button[title]').first().click()
    const text = await rawText()
    expect(text).toMatch(/^\[[a-z ,'-]+\]もう$/)
    expect(text).not.toBe('[playful, teasing]もう')
  }, 60_000)
})

describe('IME composition beside tags', () => {
  async function home(steps: number) {
    await page.keyboard.press('Home')
    for (let i = 0; i < steps; i++) await page.keyboard.press('ArrowRight')
  }

  it('composes right after a chip', async () => {
    await openGenerate()
    await setText('[gentle]')
    await compose()
    expect(await chips().allInnerTexts()).toEqual(['温和'])
    expect(await rawText()).toBe('[gentle]日本')
  }, 60_000)

  it('composes inside a scope band', async () => {
    await openGenerate()
    await setText('<slow>あい</slow>')
    await home(2)
    await compose()
    expect(await page.locator('.cm-scope-label').count()).toBe(1)
    expect(await page.locator('.cm-scope-band').innerText()).toBe('あ日本い')
    expect(await rawText()).toBe('<slow>あ日本い</slow>')
  }, 60_000)

  it('composes right after a scope opener', async () => {
    await openGenerate()
    await setText('<slow>あ</slow>')
    await home(1)
    await compose()
    expect(await rawText()).toBe('<slow>日本あ</slow>')
  }, 60_000)

  it('composes between two chips', async () => {
    await openGenerate()
    await setText('[gentle][sigh]')
    await home(1)
    await compose()
    expect(await chips().allInnerTexts()).toEqual(['温和', '叹气'])
    expect(await rawText()).toBe('[gentle]日本[sigh]')
  }, 60_000)
})

describe('a wrapped line', () => {
  const viewport = { width: 1024, height: 640 }
  const FILLER = 'ゆっくりでいいから、話してみて。'
  const LINE = `${FILLER.repeat(2)}[gentle, reassuring]<slow>${FILLER.repeat(3)}</slow>[pause]`
  const ROW = 44

  const height = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((element) => element.getBoundingClientRect().height)

  it('keeps rows of one height under one line number, with whole chips', async () => {
    await openGenerate(viewport)
    await setText(LINE)
    // Let the chips' entrance finish before they are measured.
    await page.waitForTimeout(400)
    expect(await page.locator('.cm-content .cm-line').count()).toBe(1)
    const line = await height('.cm-content .cm-line')
    expect(line).toBeGreaterThanOrEqual(3 * ROW)
    expect(line % ROW).toBe(0)
    expect(await height('.cm-content .cm-activeLine')).toBe(line)
    // The gutter's cell of the line spans its rows, with the number in the first.
    expect(await height('.cm-lineNumbers .cm-activeLineGutter')).toBe(line)

    const parts = await page
      .locator('.cm-tag-chip, .cm-scope-open, .cm-scope-close')
      .evaluateAll((elements) => elements.map((element) => element.getClientRects().length))
    expect(parts).toEqual([1, 1, 1, 1])
    const band = await page
      .locator('.cm-scope-band')
      .evaluateAll((elements) =>
        elements.flatMap((element) =>
          [...element.getClientRects()].map((rect) => Math.round(rect.top)),
        ),
      )
    expect(new Set(band).size).toBeGreaterThanOrEqual(2)
    expect(
      await page
        .locator('.cm-scroller')
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBe(0)
    await page.screenshot({ path: path.join(OUTPUT, 'generate-wrapped-zh-CN-light.png') })
  }, 60_000)

  it('moves by visual row and removes a chip whole', async () => {
    await openGenerate(viewport)
    await setText(LINE)
    const column = async () =>
      Number((await page.getByText(/^行 1，列 \d+$/).innerText()).match(/列 (\d+)/)![1])
    await page.keyboard.press('Control+Home')
    await page.keyboard.press('ArrowDown')
    // One row down in the same line, not past its end.
    const second = await column()
    expect(second).toBeGreaterThan(10)
    expect(second).toBeLessThan(60)
    await page.keyboard.press('ArrowUp')
    expect(await column()).toBe(1)

    await page.keyboard.press('Control+End')
    await page.keyboard.press('Backspace')
    expect(await chips().count()).toBe(1)
    expect(await rawText()).toBe(LINE.replace('[pause]', ''))
  }, 60_000)

  it('composes where the line wraps', async () => {
    await openGenerate(viewport)
    const text = 'あ'.repeat(80)
    await setText(text)
    await page.keyboard.press('Control+Home')
    await page.keyboard.press('End')
    await compose()
    const composed = await rawText()
    expect(composed).toMatch(/^あ+日本あ+$/)
    expect(composed.length).toBe(text.length + 2)
  }, 60_000)
})

describe('layout', () => {
  it('has no horizontal scrolling at 1024×640', async () => {
    const viewport = { width: 1024, height: 640 }
    await openGenerate(viewport)
    await page.getByRole('button', { name: '填入示例' }).click()
    await editor().press('Control+End')
    await page.keyboard.press('Shift+Home')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    )
    expect(await page.locator('main').evaluate((main) => main.scrollWidth - main.clientWidth)).toBe(
      0,
    )
    expect(
      await page
        .locator('.cm-scroller')
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    ).toBe(0)
  }, 60_000)

  for (const scheme of ['light', 'dark'] as const) {
    it(`saves a ${scheme} screenshot with the example and one error`, async () => {
      await openGenerate({ width: 1280, height: 688 }, scheme)
      await setText(EXAMPLE.replace('</slow>', ''))
      await page.keyboard.press('Control+End')
      await page.keyboard.press('Shift+ArrowLeft')
      await page.keyboard.press('Shift+ArrowLeft')
      await waitForCheck()
      // Let the chips' entrance and the error's wobble finish.
      await page.waitForTimeout(800)
      await page.screenshot({ path: path.join(OUTPUT, `generate-zh-CN-${scheme}.png`) })
    }, 60_000)
  }
})
