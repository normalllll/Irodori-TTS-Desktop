import { ArrowClockwise16Regular, Copy16Regular } from '@fluentui/react-icons'
import { useQueryClient } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiErrorMessage, showApiError, translateMessage, type Message } from '@/api/messages'
import {
  detectEnvironment,
  resourceKeys,
  useEnvironment,
  type EnvironmentResponse,
} from '@/api/resources'
import { Button } from '@/components/ui/button'
import { formatSize } from '@/features/start/format'
import { Card } from './parts'

export function environmentRows(
  t: TFunction,
  environment: EnvironmentResponse,
): [key: string, value: string][] {
  const { device } = environment
  const gpuError = device.gpu_error as Message | null | undefined
  const unknown = '—'
  return [
    [
      t('page_settings.env_gpu'),
      device.gpu?.name ??
        (gpuError ? translateMessage(t, gpuError) : t('page_settings.env_no_gpu')),
    ],
    [
      t('page_settings.env_memory_card'),
      environment.card_memory_gb ? `${environment.card_memory_gb} GB` : unknown,
    ],
    [t('page_settings.env_driver'), `${device.gpu?.driver ?? unknown} / ${device.cuda ?? unknown}`],
    ['PyTorch', device.torch ?? unknown],
    ['Python', device.python],
    [t('page_settings.env_system'), device.system],
    [t('page_settings.env_cpu'), device.cpu ?? unknown],
    [t('page_settings.env_memory'), device.memory ? formatSize(device.memory) : unknown],
    [t('page_settings.env_version'), environment.version],
    [t('page_settings.env_data'), environment.data_root],
  ]
}

export function EnvironmentCard() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const query = useEnvironment()
  const [detecting, setDetecting] = useState(false)
  const [copied, setCopied] = useState(false)
  const rows = query.data ? environmentRows(t, query.data) : []
  const notice = query.data?.settings_notice as Message | null | undefined

  const detect = async () => {
    setDetecting(true)
    setCopied(false)
    try {
      queryClient.setQueryData(resourceKeys.environment, await detectEnvironment())
    } catch (error) {
      showApiError(t, t('page_settings.action_failed'), error)
    } finally {
      setDetecting(false)
    }
  }

  const copy = async () => {
    await navigator.clipboard.writeText(rows.map(([key, value]) => `${key}: ${value}`).join('\n'))
    setCopied(true)
  }

  return (
    <Card
      title={t('page_settings.environment')}
      actions={
        <>
          <Button size="sm" disabled={detecting} onClick={() => void detect()}>
            <ArrowClockwise16Regular aria-hidden />
            {t('page_settings.redetect')}
          </Button>
          <Button size="sm" disabled={rows.length === 0} onClick={() => void copy()}>
            <Copy16Regular aria-hidden />
            {t(copied ? 'page_settings.copied' : 'page_settings.copy')}
          </Button>
        </>
      }
    >
      {notice && (
        <p className="m-0 text-xs font-bold break-words text-sound-raw">
          {translateMessage(t, notice)}
        </p>
      )}
      {query.data ? (
        <dl className="m-0 flex flex-col">
          {rows.map(([key, value]) => (
            <div
              key={key}
              className="flex items-baseline justify-between gap-4 border-b border-dashed border-border py-1.5 text-[12.5px] last:border-b-0"
            >
              <dt className="shrink-0 text-muted">{key}</dt>
              <dd className="m-0 min-w-0 text-right font-bold break-words select-text">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p role="status" className="m-0 text-xs break-words text-muted">
          {query.error ? apiErrorMessage(t, query.error) : t('page_settings.loading')}
        </p>
      )}
    </Card>
  )
}
