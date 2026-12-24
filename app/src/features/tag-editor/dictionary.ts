import data from '@tags/dictionary.json'
import vocabularyData from '@tags/vocabulary.json'

export type Category = 'tone' | 'sound' | 'pause'
export type UiLanguage = 'zh' | 'en'

export interface Scope {
  tag: string
  zh: string
  en: string
}

export interface Subgroup {
  id: string
  zh: string
  en: string
}

export interface Group extends Subgroup {
  /** The parts of a long group; empty for a short one. */
  subgroups: Subgroup[]
}

export interface Phrase {
  en: string
  zh: string
  category: Category
  tier: number
  group: string | null
  /** The part of the group, when the group has parts. */
  subgroup: string | null
  common: boolean
  /** A description of the training data that the panels do not offer; zh repeats en. */
  rare?: boolean
}

export interface DictionaryData {
  scopes: Scope[]
  groups: Group[]
  phrases: Phrase[]
}

/** vocabulary.json: [en, tier, kind index, family index, adult, combo] per description. */
export interface VocabularyData {
  kinds: string[]
  families: string[]
  phrases: [string, number, number, number, number, number][]
}

/** The descriptions of a vocabulary as phrases, named by their English text. */
export function vocabularyPhrases(data: VocabularyData): Phrase[] {
  return data.phrases.map(([en, tier, kind]) => ({
    en,
    zh: en,
    category: data.kinds[kind] as Category,
    tier,
    group: null,
    subgroup: null,
    common: false,
    rare: true,
  }))
}

/** The scope tags the model reads, in the order the backend matches misspellings against. */
export const SCOPE_TAGS = [
  'whisper',
  'emphasis',
  'soft',
  'fast',
  'slow',
  'stress',
  'forceful',
] as const

/** Splits the content of a [...] tag into phrases; the model accepts both comma widths. */
export const PHRASE_SEPARATOR = /[,，、]/

export class TagDictionary {
  readonly scopes: Scope[]
  readonly groups: Group[]
  readonly phrases: Phrase[]
  /** The panels' phrases, then every other description the model knows: what a search reads. */
  readonly searchable: Phrase[]
  private readonly byPhrase = new Map<string, Phrase>()
  private readonly byScope = new Map<string, Scope>()

  constructor(data: DictionaryData, vocabulary: Phrase[] = []) {
    for (const phrase of data.phrases) {
      const parts = data.groups.find((group) => group.id === phrase.group)?.subgroups ?? []
      if (!parts.some((part) => part.id === phrase.subgroup) && (parts.length || phrase.subgroup))
        throw new Error(`tag dictionary: ${phrase.en} has no place in ${phrase.group}`)
    }
    this.scopes = data.scopes
    this.groups = data.groups
    this.phrases = data.phrases
    for (const phrase of data.phrases) this.byPhrase.set(phrase.en.toLowerCase(), phrase)
    const rare = vocabulary.filter((phrase) => !this.byPhrase.has(phrase.en.toLowerCase()))
    for (const phrase of rare) this.byPhrase.set(phrase.en.toLowerCase(), phrase)
    this.searchable = [...data.phrases, ...rare]
    for (const scope of data.scopes) this.byScope.set(scope.tag, scope)
  }

  knows(phrase: string): boolean {
    return this.byPhrase.has(phrase.toLowerCase())
  }

  phrase(text: string): Phrase | undefined {
    return this.byPhrase.get(text.trim().toLowerCase())
  }

  scope(tag: string): Scope | undefined {
    return this.byScope.get(tag)
  }

  group(id: string): Group | undefined {
    return this.groups.find((group) => group.id === id)
  }
}

export const dictionary = new TagDictionary(
  data as DictionaryData,
  vocabularyPhrases(vocabularyData as unknown as VocabularyData),
)

/** [start, end, phrase] of each comma-separated phrase inside a [...] tag, offsets into content. */
export function phrasesOf(content: string): [number, number, string][] {
  const phrases: [number, number, string][] = []
  let start = 0
  for (const part of content.split(PHRASE_SEPARATOR)) {
    const phrase = part.trim()
    if (phrase) {
      const begin = start + part.length - part.trimStart().length
      phrases.push([begin, begin + phrase.length, phrase])
    }
    start += part.length + 1
  }
  return phrases
}

export function uiLanguage(language: string): UiLanguage {
  return language.toLowerCase().startsWith('zh') ? 'zh' : 'en'
}

/** The label of a known phrase: its Chinese name, or in English the phrase itself. */
export function phraseLabel(phrase: Phrase, language: UiLanguage): string {
  return language === 'zh' ? phrase.zh : phrase.en
}

export function scopeLabel(scope: Scope, language: UiLanguage): string {
  return language === 'zh' ? scope.zh : scope.en
}

/** Common phrases first, then by tier, then alphabetically. */
export function byUsefulness(a: Phrase, b: Phrase): number {
  return Number(b.common) - Number(a.common) || a.tier - b.tier || a.en.localeCompare(b.en)
}

/** A phrase the panels offer, with the other phrases of the same name behind it. */
export interface PhraseEntry {
  phrase: Phrase
  others: Phrase[]
}

export interface PhraseSection {
  /** The part of the group; undefined for a group without parts. */
  part?: Subgroup
  common: PhraseEntry[]
  more: PhraseEntry[]
}

/** How many phrases a part shows of itself when none of them is a common one. */
const SHOWN_WITHOUT_COMMON = 4

/** What a panel shows of a group: its parts, each with the common phrases and the rest apart.
 * Phrases with the same Chinese name mean the same; they are one entry. */
export function sectionsOf(
  id: string,
  category: Category,
  from: TagDictionary = dictionary,
): PhraseSection[] {
  const phrases = from.phrases
    .filter((phrase) => phrase.group === id && phrase.category === category)
    .sort(byUsefulness)
  const parts: (Subgroup | undefined)[] = from.group(id)?.subgroups ?? []
  return (parts.length ? parts : [undefined]).flatMap((part) => {
    const named = new Map<string, Phrase[]>()
    for (const phrase of phrases)
      if (phrase.subgroup === (part?.id ?? null))
        named.set(phrase.zh, [...(named.get(phrase.zh) ?? []), phrase])
    const entries = [...named.values()].map(([phrase, ...others]) => ({ phrase: phrase!, others }))
    if (!entries.length) return []
    const shown =
      entries.filter((entry) => entry.phrase.common).length ||
      Math.min(entries.length, SHOWN_WITHOUT_COMMON)
    return [{ part, common: entries.slice(0, shown), more: entries.slice(shown) }]
  })
}
