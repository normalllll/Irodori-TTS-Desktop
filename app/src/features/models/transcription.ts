import type { TFunction } from 'i18next'
import { create } from 'zustand'
import { ApiError } from '@/api/client'
import { translateMessage, type Message } from '@/api/messages'
import type { TaskEvent } from '@/api/types'
import { confirm } from '@/components/ui/confirm'
import { formatSize } from '@/features/start/format'
import type { Material } from '@/api/projects'

/** The check setting that runs no second model. */
export const NO_CHECK = 'none'

/** A model or add-on a transcription would have to download first. */
export interface NeededDownload {
  key: string
  title: Message
  size: number
}

/** A list a refusal carries under `key`, when that is why the request failed. */
function refusedList(error: unknown, key: string): unknown[] | null {
  if (!(error instanceof ApiError) || error.status !== 409) return null
  const list = (error.body as Record<string, unknown> | null | undefined)?.[key]
  return Array.isArray(list) && list.length ? list : null
}

/** What the backend refused to download unasked, when that is why the request failed. */
export const neededDownloads = (error: unknown) =>
  refusedList(error, 'needs_download') as NeededDownload[] | null

/** Lists downloads by name and size and asks for them. */
export function confirmDownload(
  t: TFunction,
  needed: readonly NeededDownload[],
  { hint, confirmLabel }: { hint?: string; confirmLabel?: string } = {},
): Promise<boolean> {
  const total = needed.reduce((sum, item) => sum + item.size, 0)
  const lines = needed.map((item) =>
    t('page_models.download_item', {
      name: translateMessage(t, item.title),
      size: formatSize(item.size),
    }),
  )
  if (needed.length > 1) lines.push(t('page_models.download_total', { size: formatSize(total) }))
  if (hint) lines.push('', hint)
  return confirm({
    title: t('page_models.download_title'),
    description: lines.join('\n'),
    confirmLabel: confirmLabel ?? t('page_models.download_confirm'),
  })
}

/** What the user agreed to before a transcription. */
export interface Consent {
  /** Downloading the models that are missing. */
  download: boolean
  /** Losing these recordings, whose text a person wrote or checked, or may have. */
  removeEdited: readonly string[]
}

/** Runs a request that may need models that are not installed, or remove recordings people
 * edited: when the backend says so, asks, and repeats it with the agreement. Undefined when the
 * user declines. */
export async function withConsent<T>(
  t: TFunction,
  request: (consent: Consent) => Promise<T>,
): Promise<T | undefined> {
  let consent: Consent = { download: false, removeEdited: [] }
  for (;;) {
    try {
      return await request(consent)
    } catch (error) {
      const needed = consent.download ? null : neededDownloads(error)
      const { removeEdited } = consent
      const removed = refusedList(error, 'removes_edited') as string[] | null
      if (removed?.some((id) => !removeEdited.includes(id))) {
        const agreed = await confirm({
          title: t('page_models.remove_edited_title', { count: removed.length }),
          description: t('page_models.remove_edited_description', { count: removed.length }),
          confirmLabel: t('page_models.remove_edited_confirm'),
          danger: true,
        })
        if (!agreed) return undefined
        consent = { ...consent, removeEdited: removed }
      } else if (needed) {
        const agreed = await confirmDownload(t, needed, {
          hint: t('page_models.download_choose_hint'),
          confirmLabel: t('page_models.download_and_transcribe'),
        })
        if (!agreed) return undefined
        consent = { ...consent, download: true }
      } else {
        throw error
      }
    }
  }
}

/** The recordings among `items` whose text a person wrote or checked, or may have. */
export function editedRecordings(items: readonly Material[]) {
  const kept = items.filter((item) => item.protected)
  return { kept, unknown: kept.filter((item) => item.edited === null).length }
}

/** What a finished transcription did. */
export interface TranscriptionResult {
  project: string
  /** It transcribed recordings the project already had. */
  again: boolean
  count: number
  review: number
  /** Texts left alone because a person edited them after the task was asked for. */
  kept: number
  /** Whether a second model compared the texts. */
  checked: boolean
  /** Files that could not be read. */
  unreadable: string[]
  /** Files the project already had. */
  present: string[]
}

const names = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

export function transcriptionResult(event: TaskEvent): TranscriptionResult | null {
  if (event.kind !== 'transcribe' || event.event !== 'result') return null
  const result = event.result as Record<string, unknown> | null | undefined
  if (!result || typeof result.project !== 'string') return null
  return {
    project: result.project,
    again: result.again === true,
    count: Number(result.imported) || 0,
    review: Number(result.needs_review) || 0,
    kept: Number(result.kept) || 0,
    checked: typeof result.check === 'string',
    unreadable: names(result.unreadable),
    present: names(result.present),
  }
}

export function transcriptionSummary(t: TFunction, result: TranscriptionResult): string {
  const { count, review, kept, checked, again } = result
  const parts = [t(again ? 'page_models.result_again' : 'page_models.result_imported', { count })]
  if (count > 0) {
    parts.push(
      review > 0
        ? t('page_models.result_review', { count: review })
        : t(checked ? 'page_models.result_no_review' : 'page_models.result_not_checked'),
    )
  }
  if (kept > 0) parts.push(t('page_models.result_kept', { count: kept }))
  return parts.join(' ')
}

/** `Skipped 3 files`, or null when every file was used. */
export function skippedSummary(t: TFunction, result: TranscriptionResult): string | null {
  const count = result.unreadable.length + result.present.length
  return count ? t('page_models.result_skipped', { count }) : null
}

const samePath = (a: string, b: string) =>
  a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase()

/** The last transcription of each project until it is dismissed, and the project whose
 * recordings are on screen. */
export const useTranscriptionResults = create<{
  results: TranscriptionResult[]
  shown: string | null
}>()(() => ({ results: [], shown: null }))

export const resultFor = (results: readonly TranscriptionResult[], root: string) =>
  results.find((result) => samePath(result.project, root))

export function dismissResult(root: string): void {
  useTranscriptionResults.setState(({ results }) => ({
    results: results.filter((result) => !samePath(result.project, root)),
  }))
}

/** Keeps a result for its project's page; whether that page is on screen now. */
export function keepResult(result: TranscriptionResult): boolean {
  dismissResult(result.project)
  useTranscriptionResults.setState(({ results }) => ({ results: [...results, result] }))
  const { shown } = useTranscriptionResults.getState()
  return shown !== null && samePath(shown, result.project)
}

/** A backend's name for lists: its message or its plain title. */
export const titleText = (t: TFunction, title: unknown): string =>
  translateMessage(t, title as string)
