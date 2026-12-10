const KEY = 'irodori.tagEditor.recent'
const LIMIT = 16

/** The phrases inserted last, newest first. Storage may be unavailable; then the list is empty. */
export function recentPhrases(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
  } catch {
    return []
  }
}

export function rememberPhrases(phrases: string[]): void {
  const fresh = phrases.map((phrase) => phrase.trim().toLowerCase()).filter(Boolean)
  if (fresh.length === 0) return
  const list = [...new Set([...fresh.reverse(), ...recentPhrases()])].slice(0, LIMIT)
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    // Without storage the recent tab stays empty.
  }
}
