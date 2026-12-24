import { expect, test } from 'bun:test'
import type { TaskEvent } from '@/api/types'
import i18n from 'i18next'
import { startI18n } from '@/i18n'
import { transcriptionResult, transcriptionSummary } from './transcription'

startI18n()

const summary = (language: string, result: Record<string, unknown>) =>
  transcriptionSummary(
    i18n.getFixedT(language),
    transcriptionResult({
      task_id: 'task',
      kind: 'transcribe',
      event: 'result',
      result: { project: 'C:/project', again: true, check: null, ...result },
    } as unknown as TaskEvent)!,
  )

test('a finished transcription says how many texts edited since it left alone', () => {
  expect(summary('zh-CN', { imported: 2, kept: 1 })).toBe(
    '已重新转写 2 条录音。 未使用交叉校验。 1 条在提交任务后经过人工编辑，已跳过并保持不变。',
  )
  expect(summary('zh-CN', { imported: 0, kept: 3 })).toBe(
    '已重新转写 0 条录音。 3 条在提交任务后经过人工编辑，已跳过并保持不变。',
  )
  expect(summary('en', { imported: 0, kept: 1 })).toEndWith(
    '1 was edited by hand after this task was submitted, so it was skipped and stays as it is.',
  )
  expect(summary('en', { imported: 2, kept: 0 })).not.toContain('edited')
})
