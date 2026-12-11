import { describe, expect, it } from 'bun:test'
import { rowRange } from './rowWindow'

describe('rowRange', () => {
  it('covers the rows that show, with the overscan on both sides', () => {
    expect(rowRange(0, 460, 430, 46, 6)).toEqual([0, 16])
    expect(rowRange(4600, 460, 430, 46, 6)).toEqual([94, 116])
  })

  it('stays inside the list', () => {
    expect(rowRange(19_320, 460, 430, 46, 6)).toEqual([414, 430])
    expect(rowRange(0, 460, 3, 46, 6)).toEqual([0, 3])
    expect(rowRange(0, 460, 0, 46, 6)).toEqual([0, 0])
  })

  it('renders nothing past the end when the list got shorter than the scroll position', () => {
    expect(rowRange(4600, 460, 10, 46, 6)).toEqual([10, 10])
  })
})
