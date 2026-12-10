import type { TFunction } from 'i18next'
import type { ParsedItem, ParseRequest } from '@/api/generation'
import { isMessage, translateMessage } from '@/api/messages'
import type { BatchState } from './store'

/** What to ask the backend to read; `null` while there is nothing to read. */
export function parseRequest({
  text,
  format,
  path,
}: Pick<BatchState, 'text' | 'format' | 'path'>): ParseRequest | null {
  if (path !== null) return { path, format: 'lines' }
  return text.trim() ? { text, format } : null
}

export function itemProblem(t: TFunction, item: ParsedItem): string | null {
  return isMessage(item.problem) && item.problem ? translateMessage(t, item.problem) : null
}

export function batchSummary(t: TFunction, items: readonly ParsedItem[]): string {
  const problems = items.filter((item) => item.problem).length
  return problems
    ? t('page_generate.batch_summary_problems', { count: items.length, problems })
    : t('page_generate.batch_summary', { count: items.length })
}

/** The optional columns that at least one item fills, in the order they are shown. */
export function usedColumns(items: readonly ParsedItem[]) {
  return (['voice_caption', 'style_caption', 'file_name'] as const).filter((column) =>
    items.some((item) => item[column]),
  )
}
