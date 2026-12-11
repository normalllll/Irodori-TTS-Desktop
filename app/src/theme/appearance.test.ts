import { beforeEach, describe, expect, it, vi } from 'bun:test'
import { SETTINGS_KEY, systemLanguage, useSettingsStore } from '@/stores/settings'
import { FakeMediaQueries } from '@/test/fakeMediaQueries'
import { DARK_QUERY, REDUCED_MOTION_QUERY, startAppearanceSync } from './appearance'

describe('appearance', () => {
  const initial = useSettingsStore.getState()
  let media: FakeMediaQueries
  let root: HTMLElement

  beforeEach(() => {
    localStorage.clear()
    useSettingsStore.setState(initial, true)
    media = new FakeMediaQueries()
    root = document.createElement('div')
  })

  it('follows the system theme until a theme is chosen', () => {
    const stop = startAppearanceSync({ root, matchMedia: media.matchMedia })
    expect(root.dataset.theme).toBe('light')

    media.set(DARK_QUERY, true)
    expect(root.dataset.theme).toBe('dark')

    useSettingsStore.getState().setTheme('light')
    expect(root.dataset.theme).toBe('light')
    // Transitions are held only while the new colours are computed.
    expect(root.dataset.themeSwitching).toBeUndefined()
    stop()
  })

  it('reports each change of the theme preference', () => {
    const onThemeChange = vi.fn()
    const stop = startAppearanceSync({ root, matchMedia: media.matchMedia, onThemeChange })
    useSettingsStore.getState().setLanguage('en')
    useSettingsStore.getState().setTheme('dark')

    expect(onThemeChange.mock.calls).toEqual([['system'], ['dark']])
    expect(root.lang).toBe('en')
    stop()
  })

  it('reduces motion when the setting or the system asks for it', () => {
    const stop = startAppearanceSync({ root, matchMedia: media.matchMedia })
    expect(root.dataset.reduceMotion).toBe('false')

    useSettingsStore.getState().setReduceMotion(true)
    expect(root.dataset.reduceMotion).toBe('true')

    useSettingsStore.getState().setReduceMotion(false)
    media.set(REDUCED_MOTION_QUERY, true)
    expect(root.dataset.reduceMotion).toBe('true')
    stop()
  })

  it('persists the choices', () => {
    useSettingsStore.getState().setTheme('dark')
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}')
    expect(stored.state.theme).toBe('dark')
  })

  it('picks Chinese for Chinese locales and English otherwise', () => {
    expect(systemLanguage('zh-TW')).toBe('zh-CN')
    expect(systemLanguage('ja-JP')).toBe('en')
  })
})
