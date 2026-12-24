import { describe, expect, it } from 'bun:test'
import { upgradeGenerateState } from './upgrade'

describe('the stored state of the Generate page', () => {
  it('keeps the chosen LoRA model of an earlier version and the rest as it is', () => {
    const rest = { text: 'こんにちは', modes: { 'r-1': 'caption' }, stashes: {} }
    expect(upgradeGenerateState({ voiceId: 'r-1', ...rest }, 0)).toEqual({
      loraModelId: 'r-1',
      ...rest,
    })
  })

  it('leaves the current shape and anything unknown alone', () => {
    const current = { loraModelId: 'r-1', text: '' }
    expect(upgradeGenerateState(current, 1)).toBe(current)
    expect(upgradeGenerateState(current, 0)).toBe(current)
    expect(upgradeGenerateState(null, 0)).toBeNull()
  })
})
