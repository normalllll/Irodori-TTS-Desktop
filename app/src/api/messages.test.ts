import i18n from 'i18next'
import { beforeAll, describe, expect, it } from 'bun:test'
import { startI18n } from '@/i18n'
import { useSettingsStore } from '@/stores/settings'
import { ApiError, BackendUnavailableError } from './client'
import { apiErrorMessage, translateMessage } from './messages'

beforeAll(async () => {
  useSettingsStore.setState({ language: 'en' })
  startI18n()
  await i18n.changeLanguage('en')
})

describe('translateMessage', () => {
  it('shows a plain string as it is', () => {
    expect(translateMessage(i18n.t, 'out of {memory}')).toBe('out of {memory}')
  })

  it('shows the text carried by api.text', () => {
    const message = { key: 'api.text', params: { text: 'CUDA error {code}' } }
    expect(translateMessage(i18n.t, message)).toBe('CUDA error {code}')
  })

  it('translates a value that is itself a message first', () => {
    const message = {
      key: 'api.item_problem',
      params: {
        index: 2,
        problem: { key: 'api.unknown_lora_model', params: { id: 'yui' } },
      },
    }
    expect(translateMessage(i18n.t, message)).toBe('Item 2: No such LoRA model: yui')
  })

  it('picks the plural form from the number the backend calls n', () => {
    const blocked = (n: number) =>
      translateMessage(i18n.t, {
        key: 'materials.preprocess_blocked',
        params: { n, file: 'a.wav', reason: 'empty' },
      })
    expect(blocked(1)).toBe('1 recording cannot be used: a.wav (empty)')
    expect(blocked(3)).toBe('3 recordings cannot be used, such as a.wav (empty)')
  })
})

describe('apiErrorMessage', () => {
  it('translates the error body of a refused request', () => {
    const error = new ApiError(404, { error: { key: 'api.unknown_audio', params: {} } })
    expect(apiErrorMessage(i18n.t, error)).toBe('No such audio.')
  })

  it('describes failures that carry no message', () => {
    expect(apiErrorMessage(i18n.t, new ApiError(502, 'Bad gateway'))).toBe(
      'The request failed (HTTP 502)',
    )
    expect(apiErrorMessage(i18n.t, new BackendUnavailableError())).toBe(
      'The background service is not running',
    )
    expect(apiErrorMessage(i18n.t, new TypeError('Failed to fetch'))).toBe(
      'Could not reach the background service',
    )
    expect(apiErrorMessage(i18n.t, new Error('broken'))).toBe('broken')
    expect(apiErrorMessage(i18n.t, null)).toBe('An unknown error occurred')
  })
})
