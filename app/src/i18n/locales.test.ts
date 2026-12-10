import i18n from 'i18next'
import { beforeAll, describe, expect, it } from 'bun:test'
import { resources, startI18n } from '.'

describe('translations', () => {
  beforeAll(() => startI18n())

  it('has the shell strings in both languages', () => {
    expect(Object.keys(resources['zh-CN'].translation.app_shell)).toEqual(
      Object.keys(resources.en.translation.app_shell),
    )
  })

  it('fills single-brace placeholders and picks plural forms', async () => {
    await i18n.changeLanguage('en')
    expect(i18n.t('app_shell.backend_exited', { code: 1 })).toContain('(code 1)')
    expect(i18n.t('training_page.recording_count', { count: 1 })).toBe('1 recording')
    expect(i18n.t('training_page.recording_count', { count: 2 })).toBe('2 recordings')

    await i18n.changeLanguage('zh-CN')
    expect(i18n.t('training_page.recording_count', { count: 2 })).toBe('2 条')
  })
})
