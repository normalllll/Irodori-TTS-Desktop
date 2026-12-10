/**
 * Finds mistakes in the tags of a text to be spoken. The backend's tag checker is the reference:
 * both run the test vectors in check_cases.json and report the same codes, ranges and fixes.
 * Offsets here are UTF-16 code units, as the editor counts them; the backend counts code points.
 */
import {
  dictionary as defaultDictionary,
  phrasesOf,
  SCOPE_TAGS,
  type TagDictionary,
} from './dictionary'

export type Severity = 'error' | 'warning' | 'info'

export type IssueCode =
  | 'unclosed_scope'
  | 'unmatched_close'
  | 'unknown_scope'
  | 'crossed_scopes'
  | 'empty_tag'
  | 'unclosed_bracket'
  | 'non_english_tag'
  | 'uppercase_tag'
  | 'free_phrase'

export interface Fix {
  start: number
  end: number
  text: string
}

export interface Issue {
  code: IssueCode
  severity: Severity
  start: number
  end: number
  /** Replacing this range with its text mends the issue. */
  fix: Fix | null
  /** What a message about the issue names. */
  meta: { scope: string } | { phrase: string } | null
}

/** Only `knows` is needed, so the test vectors can bring their own small dictionary. */
export type PhraseLookup = Pick<TagDictionary, 'knows'>

export const SEVERITIES: Record<IssueCode, Severity> = {
  unclosed_scope: 'error',
  unmatched_close: 'error',
  unknown_scope: 'error',
  crossed_scopes: 'error',
  empty_tag: 'error',
  unclosed_bracket: 'error',
  non_english_tag: 'warning',
  uppercase_tag: 'warning',
  free_phrase: 'info',
}

/**
 * A whole [tag], a whole <tag>, or a bracket left without its partner. A tag ends on its line.
 * Angle brackets spaced on both inner sides are no tag: "1 < 2 and 3 > 2" compares numbers.
 */
export const TOKEN = /\[[^[\]\n]*\]|<(?![ \t][^<>\n]*[ \t]>)[^<>[\]\n]*>|\[|\]/g
// Kana, Han ideographs and Hangul, in their full and half widths.
const CJK = /[ᄀ-ᇿ぀-ヿ㐀-䶿一-鿿가-힯豈-﫿ｦ-ﾟ]/
/** How far a misspelt scope name may be from the one it is taken to mean. */
const SCOPE_DISTANCE = 2

function issue(
  code: IssueCode,
  start: number,
  end: number,
  fix: [number, number, string] | null = null,
  meta: Issue['meta'] = null,
): Issue {
  return {
    code,
    severity: SEVERITIES[code],
    start,
    end,
    fix: fix && { start: fix[0], end: fix[1], text: fix[2] },
    meta,
  }
}

export function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0]!
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const next = Math.min(
        row[j]! + 1,
        row[j - 1]! + 1,
        previous + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
      previous = row[j]!
      row[j] = next
    }
  }
  return row[b.length]!
}

export function nearestScope(name: string): string | null {
  const lower = name.toLowerCase()
  let best: string = SCOPE_TAGS[0]
  for (const scope of SCOPE_TAGS) {
    if (editDistance(lower, scope) < editDistance(lower, best)) best = scope
  }
  return editDistance(lower, best) <= SCOPE_DISTANCE ? best : null
}

/** An unknown <name> or </name>: a misspelt scope, or a tag phrase written as one. */
function unknownScope(
  name: string,
  meant: string | null,
  closing: boolean,
  start: number,
  end: number,
  phrases: PhraseLookup,
): Issue {
  const phrase = name.trim().toLowerCase()
  if (meant) {
    return issue('unknown_scope', start, end, [start, end, `<${closing ? '/' : ''}${meant}>`], {
      scope: meant,
    })
  }
  if (phrases.knows(phrase)) {
    // A phrase is written once, in brackets, so its closing tag goes.
    return issue('unknown_scope', start, end, [start, end, closing ? '' : `[${phrase}]`], {
      phrase,
    })
  }
  return issue('unknown_scope', start, end)
}

function checkBracket(token: string, start: number, phrases: PhraseLookup): Issue[] {
  const end = start + token.length
  const content = token.slice(1, -1)
  if (!content.trim()) return [issue('empty_tag', start, end)]
  if (CJK.test(content)) return [issue('non_english_tag', start, end)]
  const issues: Issue[] = []
  if (content !== content.toLowerCase()) {
    issues.push(issue('uppercase_tag', start, end, [start, end, token.toLowerCase()]))
  }
  for (const [begin, stop, phrase] of phrasesOf(content)) {
    if (!phrases.knows(phrase))
      issues.push(issue('free_phrase', start + 1 + begin, start + 1 + stop))
  }
  return issues
}

/** A <name> or </name> tag. A misspelt one carries the name it is taken to mean. */
interface ScopeTag {
  name: string
  closing: boolean
  start: number
  end: number
  misspelt: boolean
}

/** [closers without an opener, closers that cross another scope, openers left open]. */
function pair(tags: ScopeTag[]): [ScopeTag[], ScopeTag[], ScopeTag[]] {
  const opened: ScopeTag[] = []
  const unmatched: ScopeTag[] = []
  const crossed: ScopeTag[] = []
  for (const tag of tags) {
    if (!tag.closing) {
      opened.push(tag)
      continue
    }
    const index = opened.findLastIndex((open) => open.name === tag.name)
    if (index < 0) {
      unmatched.push(tag)
      continue
    }
    if (index !== opened.length - 1) crossed.push(tag)
    opened.splice(index, 1)
  }
  return [unmatched, crossed, opened]
}

/**
 * The misspelt tags that are the missing partner of a correctly spelt one. Correctly spelt tags
 * pair among themselves first, so a stray misspelling disturbs no pair.
 */
function standIns(tags: ScopeTag[]): Set<ScopeTag> {
  const [unmatched, , opened] = pair(tags.filter((tag) => !tag.misspelt))
  const found = new Set<ScopeTag>()
  // The innermost open scope takes the nearest closer.
  for (const alone of [...unmatched, ...opened.reverse()]) {
    const candidates = tags.filter(
      (tag) =>
        tag.misspelt &&
        !found.has(tag) &&
        tag.name === alone.name &&
        tag.closing !== alone.closing &&
        tag.start < alone.start === alone.closing,
    )
    const chosen = alone.closing ? candidates.at(-1) : candidates[0]
    if (chosen) found.add(chosen)
  }
  return found
}

/** The mistakes in text, in the order they appear. */
export function checkText(text: string, phrases: PhraseLookup = defaultDictionary): Issue[] {
  const issues: Issue[] = []
  const tags: ScopeTag[] = []
  for (const match of text.matchAll(TOKEN)) {
    const token = match[0]
    const start = match.index
    const end = start + token.length
    if (token === '[' || token === ']') {
      issues.push(issue('unclosed_bracket', start, end))
      continue
    }
    if (token.startsWith('[')) {
      issues.push(...checkBracket(token, start, phrases))
      continue
    }
    const closing = token.startsWith('</')
    let name: string | null = token.slice(closing ? 2 : 1, -1)
    const misspelt = !(SCOPE_TAGS as readonly string[]).includes(name)
    if (misspelt) {
      const meant = nearestScope(name)
      issues.push(unknownScope(name, meant, closing, start, end, phrases))
      name = meant
      if (name === null) continue
    }
    tags.push({ name, closing, start, end, misspelt })
  }
  const partners = standIns(tags)
  const [unmatched, crossed, opened] = pair(
    tags.filter((tag) => !tag.misspelt || partners.has(tag)),
  )
  // A misspelt tag is already reported as such.
  for (const tag of unmatched) {
    if (!tag.misspelt)
      issues.push(issue('unmatched_close', tag.start, tag.end, [tag.start, tag.end, '']))
  }
  for (const tag of crossed) issues.push(issue('crossed_scopes', tag.start, tag.end))
  for (const tag of opened) {
    if (tag.misspelt) continue
    let lineEnd = text.indexOf('\n', tag.end)
    if (lineEnd < 0) lineEnd = text.length
    issues.push(issue('unclosed_scope', tag.start, tag.end, [lineEnd, lineEnd, `</${tag.name}>`]))
  }
  return issues.sort(
    (a, b) =>
      a.start - b.start || a.end - b.end || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
  )
}

export function hasErrors(issues: readonly Issue[]): boolean {
  return issues.some((item) => item.severity === 'error')
}
