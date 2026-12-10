import type { TFunction } from 'i18next'
import type { Issue } from './checker'
import { dictionary, phraseLabel, scopeLabel, type Category, type UiLanguage } from './dictionary'

export interface IssueText {
  message: string
  /** The label of the button that applies the issue's fix. */
  fix: string | null
}

const SCOPE_NAME = /^<\/?([^<>]*)>$/

function scopeName(tag: string, language: UiLanguage): string {
  const name = SCOPE_NAME.exec(tag)?.[1] ?? tag
  const scope = dictionary.scope(name)
  return scope ? scopeLabel(scope, language) : name
}

export function categoryLabel(t: TFunction, category: Category | 'raw'): string {
  return t(`tag_editor.category_${category}`)
}

/** What the problem list says about an issue, and what its fix button says. */
export function issueText(
  issue: Issue,
  doc: string,
  t: TFunction,
  language: UiLanguage,
): IssueText {
  const tag = doc.slice(issue.start, issue.end)
  const key = (name: string) => `tag_editor.issue.${name}`
  switch (issue.code) {
    case 'unclosed_scope':
      return {
        message: t(key('unclosed_scope'), { scope: scopeName(tag, language) }),
        fix: t(key('fix_line_end')),
      }
    case 'unmatched_close':
      return {
        message: t(key('unmatched_close'), { scope: scopeName(tag, language) }),
        fix: t(key('fix_delete')),
      }
    case 'crossed_scopes':
      return { message: t(key('crossed_scopes'), { scope: scopeName(tag, language) }), fix: null }
    case 'unknown_scope': {
      const message = t(key('unknown_scope'), { tag })
      const meta = issue.meta
      if (!issue.fix || !meta) return { message, fix: null }
      if ('scope' in meta) {
        return {
          message,
          fix: t(key('fix_scope'), { scope: scopeName(`<${meta.scope}>`, language) }),
        }
      }
      const phrase = dictionary.phrase(meta.phrase)
      if (!issue.fix.text || !phrase) return { message, fix: t(key('fix_delete')) }
      return {
        message,
        fix: t(key('fix_phrase'), {
          category: categoryLabel(t, phrase.category),
          label: phraseLabel(phrase, language),
        }),
      }
    }
    case 'uppercase_tag':
      return { message: t(key('uppercase_tag')), fix: t(key('fix_lower_case')) }
    case 'free_phrase':
      return { message: t(key('free_phrase'), { phrase: tag }), fix: null }
    case 'non_english_tag':
      return { message: t(key('non_english_tag'), { tag }), fix: null }
    default:
      return { message: t(key(issue.code)), fix: null }
  }
}
