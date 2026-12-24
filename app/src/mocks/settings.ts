import { http, HttpResponse, type HttpHandler } from 'msw'
import type { SettingsPatch, SettingsResponse, StorageEntry } from '@/api/settings'
import { useSettingsStore } from '@/stores/settings'
import { mockUrl, refusal } from './http'
import { mockAsrChoice, mockEnvironment } from './start'

type Settings = SettingsResponse['settings']

const settings: Settings = {
  theme: 'system',
  accent: 'aqua',
  reduce_motion: false,
  watermark: false,
  download_source: 'huggingface',
  download_endpoint: '',
  pytorch_source: '',
  api_enabled: false,
  api_port: 7863,
  project_root: 'projects',
  asr: mockAsrChoice,
  export_line_names: false,
  unload_after_minutes: 0,
  ui: {},
}

/** Whether exported files are named after their line. */
export const mockExportsLines = () => settings.export_line_names

/** The PyTorch site the backend reports: the stored choice, else the Aliyun mirror for the
 * Chinese interface and the official site for any other. */
export function pytorchSourceShown(stored: string, language: string): string {
  if (stored) return stored
  return language.startsWith('zh') ? 'aliyun' : 'official'
}

const response = (): SettingsResponse => ({
  settings: {
    ...settings,
    pytorch_source: pytorchSourceShown(
      settings.pytorch_source,
      settings.language ?? useSettingsStore.getState().language,
    ),
  },
  api_running: settings.api_enabled,
})

function storageEntries(): StorageEntry[] {
  const { data_root, cache_root } = mockEnvironment()
  const project = `${data_root}\\projects\\yui · everyday conversation`
  return [
    {
      id: 'partial',
      path: `${cache_root}\\huggingface\\hub\\models--Qwen--Qwen3-ASR\\blobs\\9f1c2e7b.incomplete`,
      kind_id: 'partial_downloads',
      project: { key: 'exports.model_resources' } as unknown as string,
      bytes: 1_240_000_000,
      referenced: false,
    },
    {
      id: 'temporary',
      path: `${project}\\temp\\initialization`,
      kind_id: 'temporary_files',
      project: 'yui · everyday conversation',
      bytes: 86_000_000,
      referenced: false,
    },
    {
      id: 'older',
      path: `${project}\\runs\\20261204-181522\\checkpoints\\step-001000`,
      kind_id: 'historical_checkpoints',
      project: 'yui · everyday conversation',
      bytes: 412_000_000,
      referenced: false,
    },
    {
      id: 'current',
      path: `${project}\\runs\\20261204-181522\\checkpoints\\step-004000`,
      kind_id: 'current_checkpoint',
      project: 'yui · everyday conversation',
      bytes: 412_000_000,
      referenced: true,
    },
  ]
}

let cleaned = new Set<string>()

const LOG = [
  '[info] loading the base model',
  '[info] step 2480 / 4000 loss=0.412 lr=1.0e-04',
  'Traceback (most recent call last):',
  '  File "train.py", line 214, in main',
  'torch.OutOfMemoryError: CUDA out of memory.',
].join('\n')

const guard =
  (answer: (request: Request) => Response | Promise<Response>) =>
  ({ request }: { request: Request }) =>
    refusal(request) ?? answer(request)

export const settingsHandlers: HttpHandler[] = [
  http.get(
    mockUrl('/v1/settings'),
    guard(() => HttpResponse.json(response())),
  ),
  http.patch(
    mockUrl('/v1/settings'),
    guard(async (request) => {
      const { asr, ...changes } = (await request.json()) as SettingsPatch
      if (asr) Object.assign(mockAsrChoice, asr)
      Object.assign(settings, changes)
      return HttpResponse.json(response())
    }),
  ),
  http.get(
    mockUrl('/v1/storage'),
    guard(() => {
      const entries = storageEntries().filter((entry) => !cleaned.has(entry.id))
      const total = entries.reduce((sum, entry) => sum + entry.bytes, 0)
      return HttpResponse.json({ entries, total })
    }),
  ),
  http.post(
    mockUrl('/v1/storage/clean'),
    guard(async (request) => {
      const { ids } = (await request.json()) as { ids: string[] }
      cleaned = new Set([...cleaned, ...ids])
      return HttpResponse.json({ ok: true })
    }),
  ),
  http.get(
    mockUrl('/v1/tasks/:id/log'),
    guard(() => HttpResponse.json({ text: LOG })),
  ),
  http.post(
    mockUrl('/v1/tasks/:id/retry'),
    guard(() => HttpResponse.json({ task_id: 'mock-retry' })),
  ),
  http.post(
    mockUrl('/v1/diagnostics/export'),
    guard(async (request) => {
      const { destination } = (await request.json()) as { destination: string }
      return HttpResponse.json({ path: destination })
    }),
  ),
]
