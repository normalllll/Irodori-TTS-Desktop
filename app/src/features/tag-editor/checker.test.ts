import cases from '@tags/check_cases.json'
import { describe, expect, it } from 'bun:test'
import { checkText, type Issue } from './checker'
import { TagDictionary, type DictionaryData } from './dictionary'

const small = new TagDictionary(cases.dictionary as DictionaryData)

/** The vectors count code points; the editor counts UTF-16 code units. */
function toUtf16(text: string, offset: number): number {
  return Array.from(text).slice(0, offset).join('').length
}

describe('checkText matches the backend test vectors', () => {
  for (const vector of cases.cases) {
    it(vector.name, () => {
      const expected = (vector.issues as Issue[]).map((item) => ({
        ...item,
        start: toUtf16(vector.text, item.start),
        end: toUtf16(vector.text, item.end),
        fix: item.fix && {
          ...item.fix,
          start: toUtf16(vector.text, item.fix.start),
          end: toUtf16(vector.text, item.fix.end),
        },
      }))
      expect(checkText(vector.text, small)).toEqual(expected)
    })
  }
})
