import { describe, expect, it } from 'bun:test'
import { dictionary, sectionsOf } from './dictionary'
import { searchPhrases } from './search'
import { chipInfo, countSpoken, countTags, estimateSeconds, scanTags } from './tags'

describe('chipInfo', () => {
  it('joins the labels of the phrases in the UI language', () => {
    expect(chipInfo('gentle, reassuring', 'zh')).toMatchObject({
      category: 'tone',
      label: '温和 · 安抚',
    })
    expect(chipInfo('gentle, reassuring', 'en').label).toBe('gentle · reassuring')
  })

  it('is a sound when any phrase is a sound', () => {
    expect(chipInfo('gentle, soft inhalation', 'zh')).toMatchObject({
      category: 'sound',
      label: '温和 · 轻轻吸气',
    })
  })

  it('is a pause only when every phrase is a pause', () => {
    expect(chipInfo('pause', 'zh').category).toBe('pause')
    expect(chipInfo('pause, long pause', 'zh').category).toBe('pause')
    expect(chipInfo('pause, gentle', 'zh').category).toBe('tone')
    expect(chipInfo('pause, creaky door', 'zh').category).toBe('tone')
  })

  it('shows unknown phrases in English beside known ones', () => {
    expect(chipInfo('gentle, like a cat', 'zh')).toMatchObject({
      category: 'tone',
      label: '温和 · like a cat',
    })
  })

  it('is a raw chip when no phrase is known', () => {
    expect(chipInfo('creaky door', 'zh')).toMatchObject({ category: 'raw', label: 'creaky door' })
    expect(chipInfo('優しく', 'zh').category).toBe('raw')
  })

  it('looks phrases up without regard to case', () => {
    expect(chipInfo('Gentle', 'zh')).toMatchObject({ category: 'tone', label: '温和' })
  })
})

describe('scanTags', () => {
  it('pairs scopes like the checker and leaves empty brackets as text', () => {
    const tokens = scanTags('<soft><slow>あ</soft></slow>[]<fast>')
    expect(tokens.map((token) => token.kind)).toEqual(['open', 'open', 'close', 'close', 'open'])
    expect(tokens[0]).toMatchObject({ scope: 'soft', close: 13 })
    expect(tokens[4]).toMatchObject({ scope: 'fast', close: null })
  })

  it('ignores unknown scope names', () => {
    expect(scanTags('<angry>あ</angry>')).toEqual([])
  })
})

describe('counting', () => {
  const MAIN =
    '[gentle, reassuring]大丈夫だよ。[soft inhalation]ゆっくりでいいから、話してみて。\n' +
    '<slow>今日はもう、何も心配しなくていいの。</slow>[pause]\n' +
    '[playful, teasing]ほら、ちゃんとこっち見て'

  it('counts spoken characters and tags', () => {
    expect(countSpoken(MAIN)).toBe(52)
    expect(countTags(MAIN)).toBe(5)
  })

  it('estimates the speech length', () => {
    expect(estimateSeconds('')).toBe(0)
    expect(estimateSeconds('あいうえおかきくけこさ')).toBeCloseTo(2)
    expect(estimateSeconds('[pause]')).toBe(0.5)
    expect(estimateSeconds('[long pause]')).toBe(1)
    expect(estimateSeconds('[gentle, sigh]')).toBe(0)
    expect(estimateSeconds('<slow>あいうえおかきくけこさ</slow>')).toBeCloseTo(2.6)
    expect(estimateSeconds('<fast>あいうえおかきくけこさ</fast>')).toBeCloseTo(1.6)
    expect(estimateSeconds('<slow><fast>あいうえおかきくけこさ</fast></slow>')).toBeCloseTo(2.08)
    expect(Math.round(estimateSeconds(MAIN))).toBe(11)
  })
})

describe('sectionsOf', () => {
  it('divides a long group and keeps every phrase reachable', () => {
    const sections = sectionsOf('breath', 'sound')
    expect(sections.map((section) => section.part?.id)).toEqual([
      'inhale',
      'exhale',
      'sigh',
      'gasp',
      'pant',
      'breathing',
      'sequence',
    ])
    expect(sections.every((section) => section.common.length > 0)).toBe(true)
    for (const group of dictionary.groups)
      for (const category of ['tone', 'sound', 'pause'] as const) {
        const reached = sectionsOf(group.id, category)
          .flatMap((section) => [...section.common, ...section.more])
          .flatMap((entry) => [entry.phrase, ...entry.others])
        const all = dictionary.phrases.filter(
          (phrase) => phrase.group === group.id && phrase.category === category,
        )
        expect(new Set(reached)).toEqual(new Set(all))
        expect(reached).toHaveLength(all.length)
      }
  })

  it('offers phrases of one name as one entry with its other spellings', () => {
    const entry = sectionsOf('breath', 'sound')
      .flatMap((section) => [...section.common, ...section.more])
      .find((item) => item.phrase.zh === '轻轻吸气')
    expect(entry?.phrase.common).toBe(true)
    expect(entry?.others.map((phrase) => phrase.en)).toContain('gentle inhale')
  })

  it('shows a short group in one piece', () => {
    const [section, ...rest] = sectionsOf('pause', 'pause')
    expect(rest).toEqual([])
    expect(section?.part).toBeUndefined()
  })
})

describe('searchPhrases', () => {
  it('finds phrases by English and by Chinese, common ones first', () => {
    const results = searchPhrases('gentle', { limit: 5 })
    expect(results[0]?.en).toBe('gentle')
    expect(
      results.every((phrase) => phrase.en.includes('gentle') || phrase.zh.includes('gentle')),
    ).toBe(true)
    const byChinese = searchPhrases('温和')
    expect(byChinese[0]?.zh).toBe('温和')
  })

  it('puts common phrases before others, then lower tiers', () => {
    const results = searchPhrases('pause')
    const firstRare = results.findIndex((phrase) => !phrase.common)
    expect(results.slice(firstRare).every((phrase) => !phrase.common)).toBe(true)
    const common = results.slice(1, firstRare)
    const tiers = common.map((phrase) => phrase.tier)
    expect(tiers).toEqual([...tiers].sort((a, b) => a - b))
  })

  it('reaches the rest of the model vocabulary after the panel phrases', () => {
    const results = searchPhrases('sobbing gasp')
    const rare = results.find((phrase) => phrase.en === 'choked sobbing gasp')
    expect(rare?.rare).toBe(true)
    expect(rare?.category).toBe('sound')
    for (const tier of [1, 2, 3]) {
      const ofTier = results.filter((phrase) => phrase.tier === tier && !phrase.common)
      const firstRare = ofTier.findIndex((phrase) => phrase.rare)
      if (firstRare >= 0) expect(ofTier.slice(firstRare).every((phrase) => phrase.rare)).toBe(true)
    }
    expect(dictionary.knows('choked sobbing gasp')).toBe(true)
  })

  it('lists common phrases for an empty query and honours the filter', () => {
    const results = searchPhrases('', {
      limit: 10,
      filter: (phrase) => phrase.category === 'sound',
    })
    expect(results).toHaveLength(10)
    expect(results.every((phrase) => phrase.common && phrase.category === 'sound')).toBe(true)
  })
})
