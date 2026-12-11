import { afterEach, describe, expect, it, vi } from 'bun:test'
import { useSettingsStore } from '@/stores/settings'
import { revealRadius, switchTheme } from './switchTheme'

afterEach(() => {
  useSettingsStore.setState({ theme: 'system' })
  delete document.documentElement.dataset.reduceMotion
})

describe('switchTheme', () => {
  it('reaches the farthest corner of the window', () => {
    expect(revealRadius(0, 0, 300, 400)).toBe(500)
    expect(revealRadius(300, 0, 300, 400)).toBe(500)
    expect(revealRadius(150, 200, 300, 400)).toBe(250)
  })

  it('switches at once when motion is reduced', () => {
    document.documentElement.dataset.reduceMotion = 'true'
    const start = vi.fn((update: () => void) => update())
    Object.assign(document, { startViewTransition: start })
    switchTheme('dark', { x: 10, y: 10 })
    expect(start).not.toHaveBeenCalled()
    expect(useSettingsStore.getState().theme).toBe('dark')
    Reflect.deleteProperty(document, 'startViewTransition')
  })
})
