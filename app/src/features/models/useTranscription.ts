import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { showApiError } from '@/api/messages'
import {
  importRecordings,
  projectKeys,
  taskKeys,
  transcribe,
  type Material,
  type Project,
} from '@/api/projects'
import { confirm, confirmWithOption } from '@/components/ui/confirm'
import { showError } from '@/components/ui/toasts'
import { editedRecordings, withDownloadConsent } from './transcription'

/** Importing and transcribing recordings of a project, asking first where it downloads models
 * or replaces what a person wrote. */
export function useTranscription(project: Project, split: boolean) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const refresh = () => {
    void client.invalidateQueries({ queryKey: projectKeys.all })
    void client.invalidateQueries({ queryKey: taskKeys.list })
  }

  /** Imports a folder; without transcripts of its own it is transcribed. */
  const importFolder = async (folder: string, csv?: string | null, withTranscripts = true) => {
    try {
      if (withTranscripts) {
        // Long recordings are cut after the import; their text is divided among the clips.
        const result = await withDownloadConsent(t, (download) =>
          importRecordings(project.id, folder, { csv, split, download }),
        )
        if (result?.imported.length === 0) showError(t('page_models.import_nothing'))
      } else {
        await withDownloadConsent(t, (download) =>
          transcribe(project.id, { folder, split, download }),
        )
      }
      refresh()
    } catch (error) {
      showApiError(t, t('page_models.import_failed'), error)
    }
  }

  /** Whether to go on, and whether to replace what people wrote too; null to stop. */
  const askToReplace = async (items: readonly Material[]): Promise<boolean | null> => {
    const { kept, unknown } = editedRecordings(items)
    if (items.length === 1) {
      if (!kept.length) return false
      const agreed = await confirm({
        title: t('page_models.replace_one_title'),
        description: t(
          unknown ? 'page_models.replace_one_unknown' : 'page_models.replace_one_edited',
        ),
        confirmLabel: t('page_models.retranscribe'),
      })
      return agreed ? true : null
    }
    const replaced = items.length - kept.length
    const lines = [t('page_models.replace_count', { count: replaced })]
    if (kept.length) lines.push(t('page_models.replace_kept', { count: kept.length }))
    if (unknown) lines.push(t('page_models.replace_unknown', { count: unknown }))
    const answer = await confirmWithOption({
      title: t('page_models.replace_title', { count: items.length }),
      description: lines.join('\n'),
      confirmLabel: t('page_models.retranscribe'),
      option: kept.length
        ? { label: t('page_models.replace_option', { count: kept.length }), required: !replaced }
        : undefined,
    })
    return answer.confirmed ? answer.option : null
  }

  const retranscribe = async (items: readonly Material[]) => {
    if (!items.length) return
    const replaceEdited = await askToReplace(items)
    if (replaceEdited === null) return
    try {
      await withDownloadConsent(t, (download) =>
        transcribe(project.id, {
          materials: items.map((item) => item.id),
          download,
          replaceEdited,
        }),
      )
      refresh()
    } catch (error) {
      showApiError(t, t('page_models.transcribe_failed'), error)
    }
  }

  return { importFolder, retranscribe }
}
