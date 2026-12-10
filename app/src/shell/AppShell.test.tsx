import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test'
import { api } from '@/api/client'
import { startI18n } from '@/i18n'
import { createAppRouter } from '@/routes/router'
import { useBackendStore } from '@/stores/backend'
import { useSettingsStore } from '@/stores/settings'
import { useTaskStore } from '@/stores/tasks'

async function renderAt(path: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  render(<RouterProvider router={router} />)
  await screen.findByRole('navigation')
  return router
}

const currentLink = () =>
  within(screen.getByRole('navigation'))
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent)

beforeAll(() => {
  useSettingsStore.setState({ language: 'en' })
  startI18n()
})

beforeEach(() => {
  useTaskStore.setState({ tasks: {}, failures: [] })
  useBackendStore.getState().setStarting()
})

describe('navigation', () => {
  it('marks only the current page', async () => {
    await renderAt('/models')
    expect(currentLink()).toEqual(['Models'])
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Models')

    await userEvent.click(screen.getByRole('link', { name: 'Settings' }))
    expect(currentLink()).toEqual(['Settings'])
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings')
  })

  it('opens the start page from the root', async () => {
    await renderAt('/')
    expect(currentLink()).toEqual(['Start'])
  })
})

describe('task bar', () => {
  it('is shown only while a task runs, and stops it', async () => {
    const cancel = vi.spyOn(api, 'cancelTask').mockResolvedValue(undefined)
    await renderAt('/generate')
    expect(screen.queryByRole('region', { name: 'Running tasks' })).not.toBeInTheDocument()

    act(() => {
      useTaskStore
        .getState()
        .apply({ task_id: 'a', kind: 'train', event: 'progress', step: 50, total: 200 })
    })
    const bar = screen.getByRole('region', { name: 'Running tasks' })
    expect(bar).toHaveTextContent('LoRA training')
    expect(bar).toHaveTextContent('50 / 200 · 25%')

    await userEvent.click(screen.getByRole('button', { name: 'Stop LoRA training' }))
    expect(cancel).toHaveBeenCalledWith('a')
    expect(bar).toHaveTextContent('Stopping…')
    cancel.mockRestore()
  })

  it('reports a failed task as a toast', async () => {
    await renderAt('/generate')
    act(() => {
      useTaskStore
        .getState()
        .apply({ task_id: 'b', kind: 'train', event: 'error', message: 'out of memory' })
    })
    // High priority toasts are mirrored into a live region.
    expect(await screen.findAllByText('LoRA training failed')).not.toHaveLength(0)
    expect(screen.getAllByText('out of memory')).not.toHaveLength(0)
  })

  it('translates the message of a failed task', async () => {
    await renderAt('/generate')
    act(() => {
      useTaskStore.getState().apply({
        task_id: 'c',
        kind: 'train',
        event: 'error',
        message: { key: 'api.unknown_voice', params: { voice: 'yui' } },
      })
    })
    expect(await screen.findAllByText('No such voice: yui')).not.toHaveLength(0)
  })
})

describe('backend banner', () => {
  it('appears when the backend exits', async () => {
    await renderAt('/start')
    expect(screen.queryByText(/background service/)).not.toBeInTheDocument()

    act(() => useBackendStore.getState().setExited(3))
    expect(screen.getByRole('alert')).toHaveTextContent('The background service exited (code 3)')
  })
})
