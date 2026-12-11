import { describe, expect, it } from 'bun:test'
import { pytorchSourceShown } from './settings'

describe('the PyTorch source the mock reports', () => {
  it('follows the language until one is chosen', () => {
    expect(pytorchSourceShown('', 'zh-CN')).toBe('aliyun')
    expect(pytorchSourceShown('', 'zh_CN')).toBe('aliyun')
    expect(pytorchSourceShown('', 'en')).toBe('official')
  })

  it('keeps a stored choice', () => {
    expect(pytorchSourceShown('nju', 'zh-CN')).toBe('nju')
    expect(pytorchSourceShown('official', 'zh-CN')).toBe('official')
    expect(pytorchSourceShown('sjtu', 'en')).toBe('sjtu')
  })
})
