import {
  dictionary as defaultDictionary,
  phraseLabel,
  phrasesOf,
  SCOPE_TAGS,
  type Category,
  type Phrase,
  type TagDictionary,
  type UiLanguage,
} from './dictionary'

/** A [...] tag with content, or a <scope> / </scope> tag the model knows. */
export type TagToken =
  | { kind: 'bracket'; from: number; to: number; content: string }
  | { kind: 'open'; from: number; to: number; scope: string; close: number | null }
  | { kind: 'close'; from: number; to: number; scope: string; paired: boolean }

const TAG = new RegExp(`\\[[^[\\]\\n]*\\]|<(/?)(${SCOPE_TAGS.join('|')})>`, 'g')

/**
 * The tags of a text, in order. An opener records the start of the closer it pairs with: a closer
 * takes the innermost open scope of its name, as the checker pairs them. Empty brackets stay text.
 */
export function scanTags(text: string): TagToken[] {
  const tokens: TagToken[] = []
  const open: Extract<TagToken, { kind: 'open' }>[] = []
  for (const match of text.matchAll(TAG)) {
    const from = match.index
    const to = from + match[0].length
    const scope = match[2]
    if (scope === undefined) {
      const content = match[0].slice(1, -1)
      if (content.trim()) tokens.push({ kind: 'bracket', from, to, content })
    } else if (match[1]) {
      const index = open.findLastIndex((tag) => tag.scope === scope)
      const opener = index >= 0 ? open.splice(index, 1)[0] : undefined
      if (opener) opener.close = from
      tokens.push({ kind: 'close', from, to, scope, paired: opener !== undefined })
    } else {
      const opener: Extract<TagToken, { kind: 'open' }> = {
        kind: 'open',
        from,
        to,
        scope,
        close: null,
      }
      open.push(opener)
      tokens.push(opener)
    }
  }
  return tokens
}

export type ChipCategory = Category | 'raw'

export interface ChipInfo {
  category: ChipCategory
  label: string
  phrases: { text: string; phrase: Phrase | undefined }[]
}

/**
 * How a [...] tag shows: each phrase by its label, joined with " · ". A sound anywhere makes it a
 * sound; only pauses make it a pause; otherwise it sets a tone. With no phrase from the dictionary
 * it is a raw chip that shows its English text. Unknown phrases beside known ones show as written.
 */
export function chipInfo(
  content: string,
  language: UiLanguage,
  dictionary: TagDictionary = defaultDictionary,
): ChipInfo {
  const phrases = phrasesOf(content).map(([, , text]) => ({
    text,
    phrase: dictionary.phrase(text),
  }))
  const known = phrases.flatMap(({ phrase }) => (phrase ? [phrase] : []))
  if (known.length === 0) {
    return { category: 'raw', label: phrases.map(({ text }) => text).join(', '), phrases }
  }
  const label = phrases
    .map(({ text, phrase }) => (phrase ? phraseLabel(phrase, language) : text))
    .join(' · ')
  let category: Category = 'tone'
  if (known.some((phrase) => phrase.category === 'sound')) category = 'sound'
  else if (phrases.every(({ phrase }) => phrase?.category === 'pause')) category = 'pause'
  return { category, label, phrases }
}

/** The category used to colour a tag in the raw view. */
export function rawCategory(content: string, dictionary: TagDictionary = defaultDictionary) {
  return chipInfo(content, 'en', dictionary).category
}

const SPACE = /\s/u

/** Characters that are spoken: everything outside tags except whitespace, by code point. */
export function countSpoken(text: string): number {
  let count = 0
  for (const char of stripTags(text)) if (!SPACE.test(char)) count++
  return count
}

/** The text with its tags removed. */
export function stripTags(text: string): string {
  let result = ''
  let last = 0
  for (const token of scanTags(text)) {
    result += text.slice(last, token.from)
    last = token.to
  }
  return result + text.slice(last)
}

/** Bracket tags and scopes; a scope counts once, by its opener. */
export function countTags(text: string): number {
  return scanTags(text).filter((token) => token.kind !== 'close').length
}

/**
 * A rough length of the speech, in seconds, for the status bar. It is no prediction of the model:
 *
 * - spoken characters (see `countSpoken`) take 1 / 5.5 s each, a plain reading pace for Japanese;
 * - a pause phrase adds 0.5 s, or 1 s when it is a long or dramatic one;
 * - characters inside <slow> take 1.3 times as long, inside <fast> 0.8 times, nested ones multiply;
 * - other tags take no time.
 */
export function estimateSeconds(text: string, dictionary: TagDictionary = defaultDictionary) {
  const CHARACTERS_PER_SECOND = 5.5
  const PACE: Record<string, number> = { slow: 1.3, fast: 0.8 }
  let seconds = 0
  let last = 0
  const scopes: string[] = []
  const pace = () => scopes.reduce((product, scope) => product * (PACE[scope] ?? 1), 1)
  const speak = (segment: string) => {
    seconds += (countSpoken(segment) / CHARACTERS_PER_SECOND) * pace()
  }
  for (const token of scanTags(text)) {
    speak(text.slice(last, token.from))
    last = token.to
    if (token.kind === 'open') {
      scopes.push(token.scope)
    } else if (token.kind === 'close') {
      const index = scopes.lastIndexOf(token.scope)
      if (index >= 0) scopes.splice(index, 1)
    } else {
      for (const [, , text] of phrasesOf(token.content)) {
        const phrase = dictionary.phrase(text)
        if (phrase?.category === 'pause') seconds += /long|dramatic/.test(phrase.en) ? 1 : 0.5
      }
    }
  }
  speak(text.slice(last))
  return seconds
}
