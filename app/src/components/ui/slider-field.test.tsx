import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, describe, expect, it, vi } from 'bun:test'
import { useState } from 'react'
import { startI18n } from '@/i18n'
import { useSettingsStore } from '@/stores/settings'
import { SliderField, type SliderFieldProps } from './slider-field'

beforeAll(() => {
  useSettingsStore.setState({ language: 'en' })
  startI18n()
})

function Field({ initial = 3, ...props }: Partial<SliderFieldProps> & { initial?: number }) {
  const [value, setValue] = useState(initial)
  return (
    <SliderField
      label="Text"
      min={0}
      max={10}
      step={0.5}
      {...props}
      value={value}
      onValueChange={(next) => {
        props.onValueChange?.(next)
        setValue(next)
      }}
    />
  )
}

const input = () => screen.getByRole('textbox', { name: 'Text' })
const slider = () => screen.getByRole('slider', { name: 'Text' })

describe('slider field', () => {
  it('keeps the slider and the number in step', async () => {
    render(<Field />)
    expect(input()).toHaveValue('3.0')

    act(() => slider().focus())
    await userEvent.keyboard('{ArrowRight}')
    expect(input()).toHaveValue('3.5')

    await userEvent.clear(input())
    await userEvent.type(input(), '7{Enter}')
    expect(input()).toHaveValue('7.0')
    expect(slider()).toHaveValue('7')
  })

  it('limits a typed value to the range and the step', async () => {
    const committed = vi.fn()
    render(<Field onValueCommitted={committed} />)

    await userEvent.clear(input())
    await userEvent.type(input(), '99{Enter}')
    expect(input()).toHaveValue('10.0')

    await userEvent.clear(input())
    await userEvent.type(input(), '-4{Enter}')
    expect(input()).toHaveValue('0.0')

    await userEvent.clear(input())
    await userEvent.type(input(), '2.26{Enter}')
    expect(input()).toHaveValue('2.3')
    expect(committed.mock.calls.map(([value]) => value)).toEqual([10, 0, 2.3])
  })

  it('commits when the input is left, and not while typing', async () => {
    const changed = vi.fn()
    render(<Field onValueChange={changed} />)

    await userEvent.clear(input())
    await userEvent.type(input(), '8')
    expect(changed).not.toHaveBeenCalled()
    await userEvent.tab()
    expect(changed).toHaveBeenCalledWith(8)
  })

  it('goes back to the value on text that is not a number, or Escape', async () => {
    const changed = vi.fn()
    render(<Field onValueChange={changed} />)

    await userEvent.clear(input())
    await userEvent.type(input(), 'loud{Enter}')
    expect(input()).toHaveValue('3.0')

    await userEvent.type(input(), '9{Escape}')
    expect(input()).toHaveValue('3.0')
    expect(changed).not.toHaveBeenCalled()
  })

  it('offers a reset only while the value differs from the default', async () => {
    const reset = () => screen.queryByRole('button', { name: 'Reset Text to default' })
    const { unmount } = render(<Field initial={4} />)
    expect(reset()).not.toBeInTheDocument()
    unmount()

    render(<Field defaultValue={3} />)
    expect(reset()).not.toBeInTheDocument()
    await userEvent.clear(input())
    await userEvent.type(input(), '5{Enter}')
    await userEvent.click(reset()!)
    expect(input()).toHaveValue('3.0')
    expect(reset()).not.toBeInTheDocument()
  })
})
