import {
  byUsefulness,
  dictionary as defaultDictionary,
  type Phrase,
  type TagDictionary,
} from './dictionary'

/** How well a phrase matches: 0 exact, 1 prefix, 2 word start, 3 anywhere; null for no match. */
function matchQuality(phrase: Phrase, query: string): number | null {
  const en = phrase.en.toLowerCase()
  if (en === query || phrase.zh === query) return 0
  if (en.startsWith(query) || phrase.zh.startsWith(query)) return 1
  if (en.split(/[\s-]+/).some((word) => word.startsWith(query))) return 2
  if (en.includes(query) || phrase.zh.includes(query)) return 3
  return null
}

/** What a search favours. The adult phrases have common ones for their own panel only. */
const favoured = (phrase: Phrase) => phrase.common && phrase.group !== 'adult'

/**
 * Phrases matching a query in English or in Chinese. An exact match leads; then common phrases,
 * then lower tiers, then the panels' phrases before the rest of the model's vocabulary, then
 * closer matches and shorter phrases. An empty query lists the panels' phrases.
 */
export function searchPhrases(
  query: string,
  options: { limit?: number; filter?: (phrase: Phrase) => boolean } = {},
  dictionary: TagDictionary = defaultDictionary,
): Phrase[] {
  const wanted = query.trim().toLowerCase()
  const found: { phrase: Phrase; quality: number }[] = []
  for (const phrase of wanted ? dictionary.searchable : dictionary.phrases) {
    if (options.filter && !options.filter(phrase)) continue
    const quality = wanted ? matchQuality(phrase, wanted) : 3
    if (quality !== null) found.push({ phrase, quality })
  }
  found.sort(
    (a, b) =>
      Number(b.quality === 0) - Number(a.quality === 0) ||
      Number(favoured(b.phrase)) - Number(favoured(a.phrase)) ||
      a.phrase.tier - b.phrase.tier ||
      Number(Boolean(a.phrase.rare)) - Number(Boolean(b.phrase.rare)) ||
      a.quality - b.quality ||
      a.phrase.en.length - b.phrase.en.length ||
      byUsefulness(a.phrase, b.phrase),
  )
  return found.slice(0, options.limit ?? found.length).map(({ phrase }) => phrase)
}
