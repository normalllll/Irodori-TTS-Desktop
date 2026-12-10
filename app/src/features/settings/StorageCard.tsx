import { ArrowClockwise16Regular, Delete16Regular } from '@fluentui/react-icons'
import { useTranslation } from 'react-i18next'
import { apiErrorMessage, showApiError, translateMessage, type Message } from '@/api/messages'
import { cleanStorage, useStorage, type StorageEntry } from '@/api/settings'
import { Button } from '@/components/ui/button'
import { confirm } from '@/components/ui/confirm'
import { StatusPill } from '@/components/ui/status-pill'
import { Tooltip } from '@/components/ui/tooltip'
import { formatSize } from '@/features/start/format'
import { Card } from './parts'

const KINDS = [
  'partial_downloads',
  'temporary_files',
  'current_checkpoint',
  'historical_checkpoints',
]

const fileName = (path: string) => path.split(/[\\/]/).at(-1) ?? path

function Entry({ entry, onClean }: { entry: StorageEntry; onClean: () => void }) {
  const { t } = useTranslation()
  const kind = KINDS.includes(entry.kind_id)
    ? t(`page_settings.kind_${entry.kind_id}`)
    : entry.kind_id
  const project = translateMessage(t, entry.project as Message)
  const clean = t('page_settings.clean_name', { name: `${kind} ${fileName(entry.path)}` })
  return (
    <li className="flex items-center gap-3 border-t border-fill-strong py-2 first:border-t-0">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5" title={entry.path}>
        <span className="text-[13px] font-bold break-words">{kind}</span>
        <span className="text-xs break-all text-muted">
          {project} · {fileName(entry.path)}
        </span>
      </div>
      <span className="shrink-0 text-xs font-bold whitespace-nowrap">
        {formatSize(entry.bytes)}
      </span>
      <span className="flex w-16 shrink-0 justify-end">
        {entry.referenced ? (
          <StatusPill>{t('page_settings.in_use')}</StatusPill>
        ) : (
          <Tooltip label={t('page_settings.clean')}>
            <Button variant="ghost" size="icon" aria-label={clean} onClick={onClean}>
              <Delete16Regular aria-hidden />
            </Button>
          </Tooltip>
        )}
      </span>
    </li>
  )
}

export function StorageCard() {
  const { t } = useTranslation()
  const storage = useStorage()
  const entries = storage.data?.entries ?? []

  const clean = async (entry: StorageEntry) => {
    const confirmed = await confirm({
      title: t('page_settings.clean_title'),
      description: `${entry.path}\n${formatSize(entry.bytes)}\n\n${t('page_settings.clean_message')}`,
      confirmLabel: t('page_settings.clean'),
      danger: true,
    })
    if (!confirmed) return
    try {
      await cleanStorage([entry.id])
    } catch (error) {
      showApiError(t, t('page_settings.action_failed'), error)
    }
    await storage.refetch()
  }

  return (
    <Card
      title={t('page_settings.storage')}
      meta={
        storage.data && t('page_settings.storage_total', { size: formatSize(storage.data.total) })
      }
      actions={
        <Button size="sm" disabled={storage.isFetching} onClick={() => void storage.refetch()}>
          <ArrowClockwise16Regular aria-hidden />
          {t('page_settings.scan')}
        </Button>
      }
    >
      {entries.length > 0 ? (
        <ul className="m-0 max-h-80 list-none overflow-y-auto p-0">
          {entries.map((entry) => (
            <Entry key={entry.id} entry={entry} onClean={() => void clean(entry)} />
          ))}
        </ul>
      ) : (
        <p role="status" className="m-0 text-xs break-words text-muted">
          {storage.error
            ? apiErrorMessage(t, storage.error)
            : storage.data
              ? t('page_settings.storage_empty')
              : t('page_settings.loading')}
        </p>
      )}
      <p className="m-0 text-xs leading-relaxed break-words text-muted">
        {t('page_settings.storage_hint')}
      </p>
    </Card>
  )
}
