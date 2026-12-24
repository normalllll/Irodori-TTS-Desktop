import { Delete16Regular } from '@fluentui/react-icons'
import { useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { showApiError } from '@/api/messages'
import { resourceKeys } from '@/api/resources'
import { settingsKeys } from '@/api/settings'
import { loraModelKeys } from '@/api/loraModels'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { showNotice } from '@/components/ui/toasts'
import { formatSize } from '@/features/start/format'

export interface InstalledFile {
  key: string
  name: string
  /** What stands beside the name, such as a version. */
  note?: string
  /** What deleting it frees. */
  bytes: number
  /** What no longer works without it. */
  consequence: string
  remove: () => Promise<unknown>
}

const CHANGED: QueryKey[] = [
  resourceKeys.resources,
  resourceKeys.asr,
  settingsKeys.storage,
  loraModelKeys.all,
]

/** The model files on this computer, each with its size and a button that deletes it. */
export function InstalledFiles({ label, files }: { label: string; files: InstalledFile[] }) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const [removing, setRemoving] = useState<string | null>(null)

  const remove = async (file: InstalledFile) => {
    const size = formatSize(file.bytes)
    const agreed = await confirm({
      title: t('page_settings.delete_files_title', { name: file.name }),
      description: `${t('page_settings.delete_files_frees', { size })}\n${file.consequence}`,
      confirmLabel: t('page_settings.delete_files'),
      danger: true,
    })
    if (!agreed) return
    setRemoving(file.key)
    try {
      await file.remove()
      showNotice(t('page_settings.files_deleted', { name: file.name, size }))
    } catch (error) {
      showApiError(t, t('page_settings.delete_files_failed'), error)
    } finally {
      setRemoving(null)
      for (const queryKey of CHANGED) void client.invalidateQueries({ queryKey })
    }
  }

  return (
    <ul aria-label={label} className="m-0 flex list-none flex-col gap-0.5 p-0">
      {files.map((file) => (
        <li key={file.key} className="flex min-w-0 items-center gap-2 text-[13px]">
          <span className="min-w-0 flex-1 truncate" title={file.name}>
            <span className="font-bold">{file.name}</span>
            {file.note && <span className="pl-1.5 text-muted select-text">{file.note}</span>}
          </span>
          <span className="shrink-0 text-xs text-muted tabular-nums">{formatSize(file.bytes)}</span>
          <Button
            size="icon"
            variant="danger"
            aria-label={t('page_settings.delete_named', { name: file.name })}
            title={t('page_settings.delete_named', { name: file.name })}
            disabled={removing !== null}
            onClick={() => void remove(file)}
          >
            <Delete16Regular aria-hidden />
          </Button>
        </li>
      ))}
    </ul>
  )
}
