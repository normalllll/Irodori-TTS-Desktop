import { describe, expect, it } from 'bun:test'
import type { TaskView } from '@/api/settings'
import { isHttpAddress, lastFailedTask, projectFolder } from './logic'

describe('settings values', () => {
  it('shows a relative project folder inside the data folder', () => {
    expect(projectFolder('projects', 'D:\\app\\data\\')).toBe('D:\\app\\data\\projects')
    expect(projectFolder('E:\\voices', 'D:\\app\\data')).toBe('E:\\voices')
  })

  it('retries the newest task that ended in an error', () => {
    const tasks = ['completed', 'interrupted', 'failed'].map(
      (status, index) => ({ id: String(index), status }) as TaskView,
    )
    expect(lastFailedTask(tasks)?.id).toBe('1')
    expect(lastFailedTask([])).toBeUndefined()
  })

  it('accepts only web addresses as a download source', () => {
    expect(isHttpAddress('http://192.168.1.2:8080/hf')).toBe(true)
    expect(isHttpAddress('https://')).toBe(false)
    expect(isHttpAddress('ftp://mirror')).toBe(false)
  })
})
