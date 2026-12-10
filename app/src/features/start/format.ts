import type { TFunction } from 'i18next'

/** Decimal units, as the backend reports download sizes. */
export function formatSize(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(bytes >= 1e11 ? 0 : 1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  return `${Math.max(0, Math.round(bytes / 1e3))} KB`
}

/** `done / total GB`, both in the unit of the total. */
export function formatProgress(doneBytes: number, totalBytes: number): string {
  if (totalBytes >= 1e9) {
    return `${(doneBytes / 1e9).toFixed(2)} / ${(totalBytes / 1e9).toFixed(2)} GB`
  }
  return `${Math.round(doneBytes / 1e6)} / ${Math.round(totalBytes / 1e6)} MB`
}

/** A remaining time, rounded the way a person would say it. */
export function formatRemaining(t: TFunction, seconds: number): string {
  if (seconds < 60) return t('page_start.seconds', { count: Math.max(1, Math.round(seconds)) })
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return t('page_start.minutes', { count: minutes })
  return t('page_start.hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 })
}
