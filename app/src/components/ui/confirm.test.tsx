import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, it } from 'bun:test'
import { startI18n } from '@/i18n'
import { useSettingsStore } from '@/stores/settings'
import { confirm, ConfirmHost } from './confirm'
import { useConfirmStore } from './confirm-store'

beforeAll(() => {
  useSettingsStore.setState({ language: 'en' })
  startI18n()
})

beforeEach(() => useConfirmStore.setState({ queue: [] }))

function ask(title: string, options: Partial<Parameters<typeof confirm>[0]> = {}) {
  let answer!: Promise<boolean>
  act(() => {
    answer = confirm({ title, ...options })
  })
  return answer
}

describe('confirm', () => {
  it('resolves with the button that is chosen', async () => {
    render(<ConfirmHost />)

    const deleted = ask('Delete it?', {
      description: 'This cannot be undone.',
      confirmLabel: 'Delete',
      danger: true,
    })
    expect(screen.getByRole('alertdialog')).toHaveTextContent('This cannot be undone.')
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await deleted).toBe(true)
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument()

    const cancelled = ask('Again?')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await cancelled).toBe(false)
  })

  it('starts on Cancel when agreeing deletes something', async () => {
    render(<ConfirmHost />)
    const answer = ask('Delete them?', {
      description: 'A long text. '.repeat(200),
      confirmLabel: 'Delete',
      danger: true,
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    expect(await answer).toBe(false)
  })

  it('treats Escape as cancel', async () => {
    render(<ConfirmHost />)
    const answer = ask('Leave?')
    await userEvent.keyboard('{Escape}')
    expect(await answer).toBe(false)
  })

  it('asks a second question after the first', async () => {
    render(<ConfirmHost />)
    const first = ask('First?')
    const second = ask('Second?')
    expect(screen.getByRole('alertdialog')).toHaveTextContent('First?')

    await userEvent.click(screen.getByRole('button', { name: 'OK' }))
    expect(await first).toBe(true)
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Second?')

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await second).toBe(false)
  })
})
