import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  fileName,
  generationApi,
  generationBody,
  type HistoryRecord,
  type Reference,
  type Voice,
} from '@/api/generation'
import { showApiError } from '@/api/messages'
import { confirm } from '@/components/ui/confirm'
import { showError } from '@/components/ui/toasts'
import { currentSettings, KEYS, parametersQuery, writeSettings } from './queries'
import { defaultMode, effectiveSettings, recordMode, recordSettings, recordVoice } from './settings'
import { useGenerateStore } from './store'
import type { Generation } from './useGeneration'

/** What can be done with a generation of the history. */
export function useRecordActions(voices: readonly Voice[], generation: Generation) {
  const { t } = useTranslation()
  const client = useQueryClient()

  /** Writes a record's text, model and settings back into every input. */
  const fillBack = async (record: HistoryRecord) => {
    const store = useGenerateStore.getState()
    const target = recordVoice(record, voices)
    const voiceId = target ?? store.voiceId
    let complete = target !== null
    try {
      const loaded = await client.fetchQuery(parametersQuery(voiceId))
      const current = currentSettings(client, voiceId) ?? loaded
      const references: Reference[] = []
      for (const path of record.request.ref_wavs ?? []) {
        // A copy the model still lists keeps its name; any other is described again.
        const known = current.references.find((item) => item.path === path && !item.missing)
        const found = known ?? (await generationApi.addReference(path).catch(() => null))
        if (found) references.push(found)
        else complete = false
      }
      const mode =
        recordMode(record) ?? useGenerateStore.getState().modes[voiceId] ?? defaultMode(current)
      store.setVoice(voiceId)
      store.setText(record.request.text)
      store.setMode(voiceId, mode)
      writeSettings(client, voiceId, recordSettings(record, current, references), mode, (error) =>
        showApiError(t, t('page_generate.save_failed'), error),
      )
      useGenerateStore.setState({
        outputId: record.id,
        error: complete ? null : t('page_generate.fill_back_incomplete'),
      })
    } catch (error) {
      showApiError(t, t('page_generate.fill_back_failed'), error)
    }
  }

  /** Runs a record's request again, leaving the inputs as they are. */
  const regenerate = async (record: HistoryRecord) => {
    const voiceId = recordVoice(record, voices)
    if (voiceId === null) {
      showError(t('page_generate.regenerate_failed'), t('page_generate.model_gone'))
      return
    }
    try {
      const loaded = await client.fetchQuery(parametersQuery(voiceId))
      const saved = currentSettings(client, voiceId) ?? loaded
      const references = (record.request.ref_wavs ?? []).map((path) => ({
        path,
        name: fileName(path),
        duration: 0,
        missing: false,
      }))
      const settings = {
        ...recordSettings(record, saved, references),
        // The request asked for this seed, or for a random one.
        seed: record.request.seed ?? -1,
      }
      const mode = recordMode(record) ?? defaultMode(settings)
      await generation.start(
        generationBody(record.request.text, voiceId, effectiveSettings(settings, mode)),
      )
    } catch (error) {
      showApiError(t, t('page_generate.regenerate_failed'), error)
    }
  }

  const remove = async (record: HistoryRecord) => {
    const confirmed = await confirm({
      title: t('page_generate.delete_title'),
      description: t('page_generate.delete_message'),
      confirmLabel: t('page_generate.delete'),
      danger: true,
    })
    if (!confirmed) return
    try {
      await generationApi.deleteRecord(record.id)
      if (useGenerateStore.getState().outputId === record.id) {
        useGenerateStore.setState({ outputId: null })
      }
      await client.invalidateQueries({ queryKey: KEYS.history })
    } catch (error) {
      showApiError(t, t('page_generate.delete_failed'), error)
    }
  }

  const show = (record: HistoryRecord) => useGenerateStore.setState({ outputId: record.id })

  return { fillBack, regenerate, remove, show }
}

export type RecordActions = ReturnType<typeof useRecordActions>
