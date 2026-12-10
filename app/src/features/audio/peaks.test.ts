import { describe, expect, it } from 'bun:test'
import { formatTime, reducePeaks } from './peaks'

const samples = (...values: number[]) => Float32Array.from(values)

describe('reducePeaks', () => {
  it('takes the largest absolute sample of each slice', () => {
    expect(reducePeaks([samples(0.25, -0.75, 0.5, 0, -0.125, 0.125)], 3)).toEqual([
      0.75, 0.5, 0.125,
    ])
  })

  it('looks at every channel', () => {
    expect(reducePeaks([samples(0.25, 0.25), samples(-0.5, 0.125)], 2)).toEqual([0.5, 0.25])
  })

  it('covers all samples when they do not divide evenly', () => {
    expect(reducePeaks([samples(0, 0, 0, 0, 0, 0, 1)], 3)).toEqual([0, 0, 1])
  })

  it('repeats samples when there are fewer than slices', () => {
    expect(reducePeaks([samples(0.5, 1)], 4)).toEqual([0.5, 0.5, 1, 1])
  })

  it('is silent for empty audio', () => {
    expect(reducePeaks([samples()], 2)).toEqual([0, 0])
    expect(reducePeaks([], 2)).toEqual([0, 0])
    expect(reducePeaks([samples(1)], 0)).toEqual([])
  })
})

describe('formatTime', () => {
  it('writes minutes, seconds and tenths', () => {
    expect(formatTime(4.32)).toBe('0:04.3')
    expect(formatTime(59.96)).toBe('1:00.0')
    expect(formatTime(0)).toBe('0:00.0')
  })
})
