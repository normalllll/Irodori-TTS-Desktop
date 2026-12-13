import { describe, expect, test } from 'bun:test'
import { avatarColour, cropOf, initial, move, place } from './avatar'

describe('avatar crop', () => {
  const image = { width: 400, height: 200 }

  test('fills the view and starts centred', () => {
    const at = place(100, image, 1)
    expect(at).toEqual({ scale: 0.5, x: -50, y: 0 })
    expect(cropOf(100, image, at)).toEqual({ left: 0.25, top: 0, width: 0.5, height: 1 })
  })

  test('never moves the picture off the view', () => {
    const at = place(100, image, 1)
    expect(move(100, image, at, 500, 500)).toEqual({ scale: 0.5, x: 0, y: 0 })
    expect(move(100, image, at, -500, -500)).toEqual({ scale: 0.5, x: -100, y: 0 })
  })

  test('zooming keeps the centre of the view', () => {
    const at = place(100, image, 2, place(100, image, 1))
    expect(at.scale).toBe(1)
    expect(cropOf(100, image, at)).toEqual({ left: 0.375, top: 0.25, width: 0.25, height: 0.5 })
  })
})

test('a model keeps one colour and its first letter', () => {
  expect(avatarColour('project-1')).toBe(avatarColour('project-1'))
  expect(initial('  カズマ')).toBe('カ')
  expect(initial('')).toBe('?')
})
