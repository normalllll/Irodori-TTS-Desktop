import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  fileName,
  generationApi,
  generationBody,
  type HistoryRecord,
  type Reference,
  type LoraModel,
} from '@/api/generation'
import { showApiError } from '@/api/messages'
import { confirm } from '@/components/ui/confirm'
import { showError, showNotice } from '@/components/ui/toasts'
import { pickFolder } from '@/platform/files'
import { currentSettings, KEYS, parametersQuery, writeSettings } from './queries'
import { defaultMode, effectiveSettings, recordMode, recordSettings, recordModel } from './settings'
import { useGenerateStore } from './store'
import type { Generation } from './useGeneration'

/** What can be done with a generation of the history. */
export function useRecordActions(loraModels: readonly LoraModel[], generation: Generation) {
  const { t } = useTranslation()
  const client = useQueryClient()

  /** Writes a record's text, model and settings back into every input. */
  const fillBack = async (record: HistoryRecord) => {
    const store = useGenerateStore.getState()
    const target = recordModel(record, loraModels)
    const loraModelId = target ?? store.loraModelId
    let complete = target !== null
    try {
      const loaded = await client.fetchQuery(parametersQuery(loraModelId))
      const current = currentSettings(client, loraModelId) ?? loaded
      const references: Reference[] = []
      for (const path of record.request.ref_wavs ?? []) {
        // A copy the model still lists keeps its name; any other is described again.
        const known = current.references.find((item) => item.path === path && !item.missing)
        const found = known ?? (await generationApi.addReference(path).catch(() => null))
        if (found) references.push(found)
        else complete = false
      }
      const mode =
        recordMode(record) ?? useGenerateStore.getState().modes[loraModelId] ?? defaultMode(current)
      store.setLoraModel(loraModelId)
      store.setText(record.request.text)
      store.setMode(loraModelId, mode)
      writeSettings(
        client,
        loraModelId,
        recordSettings(record, current, references),
        mode,
        (error) => showApiError(t, t('page_generate.save_failed'), error),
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
    const loraModelId = recordModel(record, loraModels)
    if (loraModelId === null) {
      showError(t('page_generate.regenerate_failed'), t('page_generate.model_gone'))
      return
    }
    try {
      const loaded = await client.fetchQuery(parametersQuery(loraModelId))
      const saved = currentSettings(client, loraModelId) ?? loaded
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
        generationBody(record.request.text, loraModelId, effectiveSettings(settings, mode)),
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

  /** Deletes the records after asking; true when they were deleted. `all` says they are every
   * record of the history, which the question then says. */
  const removeMany = async (records: readonly HistoryRecord[], all: boolean) => {
    const count = records.length
    const confirmed = await confirm({
      title: t(all ? 'page_generate.delete_all_title' : 'page_generate.delete_many_title', {
        count,
      }),
      description: t('page_generate.delete_many_message'),
      confirmLabel: t('page_generate.delete_count', { count }),
      danger: true,
    })
    if (!confirmed) return false
    try {
      const ids = records.map((record) => record.id)
      const answer = await generationApi.removeRecords(ids)
      const failed = new Set(answer.failed)
      const outputId = useGenerateStore.getState().outputId
      if (outputId && ids.includes(outputId) && !failed.has(outputId)) {
        useGenerateStore.setState({ outputId: null })
      }
      if (failed.size > 0) {
        showError(
          t('page_generate.delete_partly', { count: answer.count, failed: failed.size }),
          t('page_generate.delete_partly_detail'),
        )
      }
      return true
    } catch (error) {
      showApiError(t, t('page_generate.delete_failed'), error)
      return false
    } finally {
      await client.invalidateQueries({ queryKey: KEYS.history })
    }
  }

  /** Writes the records' audio into a folder the user chooses, oldest first. */
  const exportMany = async (records: readonly HistoryRecord[]) => {
    try {
      const folder = await pickFolder()
      if (!folder) return
      const { files } = await generationApi.exportRecords(
        records.map((record) => record.id),
        folder,
      )
      const missing = records.length - files.length
      showNotice(
        t('page_generate.batch_exported', { count: files.length, folder }),
        missing ? t('page_generate.export_missing', { count: missing }) : undefined,
      )
    } catch (error) {
      showApiError(t, t('page_generate.export_failed'), error)
    }
  }

  const show = (record: HistoryRecord) => useGenerateStore.setState({ outputId: record.id })

  return { fillBack, regenerate, remove, removeMany, exportMany, show }
}

export type RecordActions = ReturnType<typeof useRecordActions>
