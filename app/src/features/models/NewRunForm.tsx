import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { apiErrorMessage, isMessage, showApiError, translateMessage } from '@/api/messages'
import { initializeProject, projectKeys, type Project } from '@/api/projects'
import { useTaskFollow } from '@/api/taskEvents'
import type { TaskEvent } from '@/api/types'
import { createRun, recommend, runKeys, type Run, type TrainValues } from '@/api/training'
import { Button } from '@/components/ui/button'
import { cn } from '@/components/ui/cn'
import { Collapsible } from '@/components/ui/collapsible'
import { Select } from '@/components/ui/select'
import { TextField } from '@/components/ui/text-field'
import {
  ADVANCED_FIELDS,
  COMMON_FIELDS,
  epochHint,
  formatLearningRate,
  parseLearningRate,
  TUNED,
  uniqueRunName,
  validateRunForm,
  type FormField,
} from './state'
import { PANEL } from './ui'

type Fields = Record<FormField, string>

const CHOICES = new Set<FormField>(['gradient_checkpointing', 'length_bucket_enabled'])

/** The settings the recommendation fills in; the rest have fixed defaults. */
const DEFAULTS: TrainValues = {
  max_steps: 0,
  learning_rate: 1e-4,
  batch_size: 0,
  gradient_accumulation_steps: 0,
  lora_r: 16,
  lora_alpha: 32,
  save_every: 500,
  warmup_steps: 0,
  valid_every: 0,
  seed: 0,
  gradient_checkpointing: null,
  length_bucket_enabled: false,
}

function toFields(values: TrainValues): Fields {
  const fields = {} as Fields
  for (const field of [...COMMON_FIELDS, ...ADVANCED_FIELDS]) {
    const value = values[field]
    if (field === 'learning_rate') fields[field] = formatLearningRate(value as number)
    else if (CHOICES.has(field))
      fields[field] = value === null || value === undefined ? '' : String(value)
    else fields[field] = typeof value === 'number' && value !== 0 ? String(value) : ''
  }
  return fields
}

/** The form's text as training values; an empty number is 0, which the backend reads as unset. */
export function toValues(fields: Fields): TrainValues {
  const values: Record<string, unknown> = {}
  for (const field of [...COMMON_FIELDS, ...ADVANCED_FIELDS]) {
    const text = fields[field]?.trim() ?? ''
    if (field === 'learning_rate') values[field] = parseLearningRate(text) ?? undefined
    else if (CHOICES.has(field)) values[field] = text === '' ? null : text === 'true'
    else values[field] = text === '' ? 0 : Number(text)
  }
  return values as TrainValues
}

export interface NewRunFormProps {
  project: Project
  runs: readonly Run[]
  busy: boolean
  onCancel?: () => void
  onStarted: (runId: string | null) => void
}

export function NewRunForm({ project, runs, busy, onCancel, onStarted }: NewRunFormProps) {
  const { t } = useTranslation()
  const client = useQueryClient()
  const included = project.materials.filter((item) => item.included).length
  const [name, setName] = useState(() =>
    uniqueRunName(
      project.name,
      runs.map((run) => run.name),
    ),
  )
  const [preset, setPreset] = useState('recommended')
  const [fields, setFields] = useState<Fields>(() => toFields(DEFAULTS))
  const [recommendTask, setRecommendTask] = useState<string | null>(null)
  const [recommendError, setRecommendError] = useState<string | null>(null)
  const [submitted, setSubmitted] = useState(false)
  const [starting, setStarting] = useState(false)
  const follow = useTaskFollow(recommendTask)

  const values = useMemo(() => toValues(fields), [fields])
  const errors = validateRunForm({ name, values }, included)
  const hint = epochHint(values, included)
  const valid = Object.keys(errors).length === 0

  const askRecommendation = async () => {
    setRecommendError(null)
    try {
      const settings = { ...values }
      for (const field of TUNED) settings[field] = 0
      settings.gradient_checkpointing = null
      const { task_id } = await recommend(project.id, settings)
      setRecommendTask(task_id)
    } catch (error) {
      setRecommendError(apiErrorMessage(t, error))
    }
  }

  useEffect(() => {
    // Asked once when the form opens; the button asks again.
    const timer = setTimeout(() => included > 0 && void askRecommendation())
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The recommendation's result fills the fields once, when it arrives.
  const [answered, setAnswered] = useState<TaskEvent | null>(null)
  const final = follow.final
  if (final && final !== answered) {
    setAnswered(final)
    setRecommendTask(null)
    if (final.event !== 'result') {
      setRecommendError(
        isMessage(final.message)
          ? translateMessage(t, final.message)
          : t('page_models.recommend_failed'),
      )
    } else {
      const result = (final.result as { values?: TrainValues } | null)?.values
      if (result)
        setFields((current) => {
          const next = { ...current }
          const filled = toFields(result)
          for (const field of [...TUNED, 'gradient_checkpointing'] as const)
            next[field] = filled[field]
          return next
        })
    }
  }

  const applyPreset = (value: string) => {
    setPreset(value)
    if (value === 'recommended') {
      setFields(toFields(DEFAULTS))
      void askRecommendation()
      return
    }
    const run = runs.find((item) => item.id === value)
    if (run?.config?.train) setFields(toFields({ ...DEFAULTS, ...run.config.train }))
  }

  const start = async () => {
    setSubmitted(true)
    if (!valid || starting) return
    setStarting(true)
    try {
      if (project.initialized) {
        const created = await createRun(project.id, {
          name: name.trim(),
          values,
          base: null,
          start: true,
        })
        onStarted(created.run.id)
      } else {
        await initializeProject(project.id, { name: name.trim(), values, base: null })
        onStarted(null)
      }
      void client.invalidateQueries({ queryKey: runKeys.all(project.id) })
      void client.invalidateQueries({ queryKey: projectKeys.all })
    } catch (error) {
      showApiError(t, t('page_models.start_failed'), error)
    } finally {
      setStarting(false)
    }
  }

  const field = (key: FormField) => {
    const error = submitted || fields[key] !== '' ? errors[key] : undefined
    if (CHOICES.has(key)) {
      return (
        <Select
          key={key}
          label={t(`page_models.field_${key}`)}
          value={fields[key] === '' ? null : fields[key]}
          placeholder={t('page_models.not_set')}
          onValueChange={(value) => setFields((current) => ({ ...current, [key]: value }))}
          options={[
            { value: 'true', label: t('page_models.option_on') },
            { value: 'false', label: t('page_models.option_off') },
          ]}
        />
      )
    }
    return (
      <TextField
        key={key}
        label={t(`page_models.field_${key}`)}
        value={fields[key]}
        inputMode={key === 'learning_rate' ? 'decimal' : 'numeric'}
        placeholder={
          (TUNED as readonly string[]).includes(key) ? t('page_models.not_set') : undefined
        }
        error={error ? t(`page_models.${error}`, { count: included }) : undefined}
        onChange={(event) => setFields((current) => ({ ...current, [key]: event.target.value }))}
      />
    )
  }

  const recommending = recommendTask !== null

  return (
    <section
      aria-label={t('page_models.new_run')}
      className={cn(PANEL, 'flex min-h-0 flex-1 flex-col overflow-hidden')}
    >
      <div className="flex shrink-0 flex-col gap-1 px-[26px] pt-[22px] pb-3">
        <h3 className="m-0 text-lg font-extrabold">{t('page_models.new_run')}</h3>
        {!project.initialized && (
          <p className="m-0 text-[13px] break-words text-fg-4">
            {t('page_models.preprocess_first_note', { count: included })}
          </p>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[26px] pb-4">
        <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,1fr)] gap-3.5 max-[1180px]:grid-cols-1">
          <TextField
            label={t('page_models.run_name')}
            value={name}
            maxLength={200}
            error={submitted && errors.name ? t(`page_models.${errors.name}`) : undefined}
            onChange={(event) => setName(event.target.value)}
          />
          <Select
            label={t('page_models.preset')}
            value={preset}
            onValueChange={applyPreset}
            options={[
              { value: 'recommended', label: t('page_models.preset_recommended') },
              ...runs
                .filter((run) => run.config?.train)
                .map((run) => ({
                  value: run.id,
                  label: t('page_models.preset_from_run', { name: run.name }),
                })),
            ]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-[14px] bg-accent-soft px-3.5 py-2.5 text-accent-soft-fg">
          <p className="m-0 min-w-0 flex-1 text-[12.5px] font-semibold break-words">
            {recommendError ??
              (recommending
                ? t('page_models.recommending')
                : t('page_models.recommend_note', { count: included }))}
          </p>
          <Button
            size="sm"
            className="bg-surface"
            disabled={recommending || included === 0}
            onClick={() => void askRecommendation()}
          >
            {t('page_models.recommend_again')}
          </Button>
        </div>

        <div className="grid grid-cols-3 gap-3.5 max-[1180px]:grid-cols-2">
          {COMMON_FIELDS.map(field)}
        </div>

        <Collapsible label={t('page_models.advanced')}>
          <div className="grid grid-cols-4 gap-3.5 pt-1.5 max-[1180px]:grid-cols-2">
            {ADVANCED_FIELDS.map(field)}
          </div>
        </Collapsible>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-fill-strong px-[26px] py-3.5">
        <p className="m-0 min-w-0 flex-1 text-xs break-words text-muted">
          {busy
            ? t('page_models.wait_for_task')
            : hint.perStep > 0
              ? t('page_models.epoch_hint', { samples: hint.perStep, epochs: hint.epochs }) +
                (hint.few ? t('page_models.epoch_hint_few', { count: included }) : '')
              : ''}
        </p>
        {onCancel && (
          <Button size="pill" onClick={onCancel}>
            {t('ui.cancel')}
          </Button>
        )}
        <Button
          variant="primary"
          size="pill"
          disabled={starting || recommending || included === 0}
          onClick={() => void start()}
        >
          {project.initialized
            ? t('page_models.start_training')
            : t('page_models.preprocess_and_train')}
        </Button>
      </div>
    </section>
  )
}
