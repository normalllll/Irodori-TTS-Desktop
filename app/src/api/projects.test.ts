import { describe, expect, it } from 'bun:test'
import { decodePeakSet, decodePeaks, peaksSignature } from './projects'

describe('waveform peaks', () => {
  it('turns each (min, max) pair into its larger magnitude', () => {
    const encoded = btoa(String.fromCharCode(0, 0, -64 & 0xff, 32, -10 & 0xff, 127))
    const values = decodePeaks(encoded)
    expect(values.length).toBe(3)
    ;[0, 64 / 127, 1].forEach((value, index) => expect(values[index]).toBeCloseTo(value, 5))
  })

  it('leaves out recordings whose audio could not be read', () => {
    const peaks = decodePeakSet({ a: btoa(String.fromCharCode(0, 10)), b: '' })
    expect([...peaks.keys()]).toEqual(['a'])
  })

  it('changes its query signature when a recording or its audio changes', () => {
    const one = [{ id: 'a', sha256: 'x' }]
    expect(peaksSignature(one)).toBe(peaksSignature([{ id: 'a', sha256: 'x' }]))
    expect(peaksSignature(one)).not.toBe(peaksSignature([{ id: 'a', sha256: 'y' }]))
    expect(peaksSignature(one)).not.toBe(peaksSignature([...one, { id: 'b', sha256: 'x' }]))
  })
})
