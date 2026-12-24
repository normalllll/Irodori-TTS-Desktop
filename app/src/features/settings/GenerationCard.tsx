import { useTranslation } from 'react-i18next'
import { useResources } from '@/api/resources'
import { useSettings } from '@/api/settings'
import { Select, type SelectOption } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Card, Row } from './parts'
import { useSaveSettings } from './useSaveSettings'

/** The value of a list for what the app chooses, which the settings keep as null. */
const AUTO = 'auto'
const UNLOAD_MINUTES = [0, 5, 15, 30] as const

type Model = 'standard' | 'low_vram' | 'fast'
const MODELS: { value: Model; key: string }[] = [
  { value: 'standard', key: 'models.variant_standard' },
  { value: 'low_vram', key: 'models.variant_low_vram' },
  { value: 'fast', key: 'models.variant_fast' },
]

/** What speech is generated on, and what happens to the model and the files afterwards. */
export function GenerationCard() {
  const { t } = useTranslation()
  const settings = useSettings().data?.settings
  const resources = useResources().data
  const save = useSaveSettings()
  if (!settings || !resources) return null

  const bases = resources.bases
  // A base that was deleted since leaves the choice to the app.
  const base = bases.find((item) => item.id === settings.generation_base)
  const usable = base ? [base] : bases
  const installed = (model: Model) =>
    usable.some((item) =>
      model === 'standard' ? item.has_standard : item.variants.includes(model),
    )
  const chosen = MODELS.find(({ value }) => value === settings.generation_model)?.value ?? AUTO
  const models: SelectOption<Model | typeof AUTO>[] = [
    { value: AUTO, label: t('page_settings.automatic') },
    // What no installed base has is only offered to say that it is chosen.
    ...MODELS.filter(({ value }) => value !== 'fast' || installed(value) || chosen === value).map(
      ({ value, key }) => ({
        value,
        label: t(key),
        detail: installed(value) ? undefined : t('page_settings.not_installed'),
        disabled: !installed(value),
      }),
    ),
  ]

  return (
    <Card title={t('page_settings.generation')}>
      <Row
        label={t('page_settings.generation_base')}
        hint={t('page_settings.generation_base_hint')}
      >
        <Select
          aria-label={t('page_settings.generation_base')}
          className="w-56"
          value={base?.id ?? AUTO}
          onValueChange={(value) => void save({ generation_base: value === AUTO ? null : value })}
          options={[
            { value: AUTO, label: t('page_settings.automatic') },
            ...bases.map((item) => ({ value: item.id, label: item.name })),
          ]}
        />
      </Row>
      <Row
        label={t('page_settings.generation_model')}
        hint={t('page_settings.generation_model_hint')}
      >
        <Select
          aria-label={t('page_settings.generation_model')}
          className="w-56"
          value={chosen}
          onValueChange={(value) => void save({ generation_model: value === AUTO ? null : value })}
          options={models}
        />
      </Row>
      <Row label={t('page_settings.unload_after')} hint={t('page_settings.unload_after_hint')}>
        <Select
          aria-label={t('page_settings.unload_after')}
          className="w-44"
          value={String(settings.unload_after_minutes)}
          onValueChange={(value) =>
            void save({
              unload_after_minutes: UNLOAD_MINUTES.find((minutes) => String(minutes) === value)!,
            })
          }
          options={UNLOAD_MINUTES.map((minutes) => ({
            value: String(minutes),
            label: minutes
              ? t('page_settings.minutes', { count: minutes })
              : t('page_settings.never'),
          }))}
        />
      </Row>
      <Row label={t('page_settings.export_names')} hint={t('page_settings.export_names_hint')}>
        <Switch
          aria-label={t('page_settings.export_names')}
          checked={settings.export_line_names}
          onCheckedChange={(checked) => void save({ export_line_names: checked })}
        />
      </Row>
    </Card>
  )
}
