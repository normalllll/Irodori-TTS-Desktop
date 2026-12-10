import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'bun:test'
import { useState } from 'react'
import { Segmented } from './segmented'

function Switcher({ onChange }: { onChange: (value: string) => void }) {
  const [value, setValue] = useState<'audio' | 'text'>('audio')
  return (
    <Segmented
      aria-label="Voice source"
      value={value}
      onValueChange={(next) => {
        onChange(next)
        setValue(next)
      }}
      options={[
        { value: 'audio', label: 'Reference audio' },
        { value: 'text', label: 'Description' },
      ]}
    />
  )
}

const choice = (name: string) => screen.getByRole('radio', { name })

describe('segmented switch', () => {
  it('chooses by click and by arrow keys', async () => {
    const changed = vi.fn()
    render(<Switcher onChange={changed} />)
    expect(screen.getByRole('radiogroup', { name: 'Voice source' })).toBeInTheDocument()
    expect(choice('Reference audio')).toBeChecked()

    await userEvent.click(choice('Description'))
    expect(choice('Description')).toBeChecked()
    expect(changed).toHaveBeenLastCalledWith('text')

    await userEvent.keyboard('{ArrowLeft}')
    expect(choice('Reference audio')).toBeChecked()
    expect(changed).toHaveBeenLastCalledWith('audio')
  })
})
