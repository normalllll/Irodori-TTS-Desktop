const KIND_KEYS: Record<string, string> = {
  initialize: 'tasks.data_initialization',
  train: 'tasks.lora_training',
  recommend: 'tasks.training_recommendation',
  generate: 'tasks.generation',
  batch: 'tasks.batch_generation',
  preview: 'tasks.sample_generation',
  resources: 'tasks.model_download',
  transcribe: 'tasks.transcription',
  addon: 'tasks.addon_install',
  pytorch: 'pytorch.task',
  models: 'tasks.model_download',
  import_models: 'tasks.import_models',
  export_models: 'tasks.export_models',
}

/** The translation key naming a kind of task. */
export function taskKindKey(kind: string): string {
  return KIND_KEYS[kind] ?? 'app_shell.task_unknown'
}
