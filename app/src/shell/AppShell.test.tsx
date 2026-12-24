import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, RouterProvider } from '@tanstack/react-router'
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'bun:test'
import { api } from '@/api/client'
import { startI18n } from '@/i18n'
import { MOCK_ENDPOINT } from '@/mocks/http'
import { createAppRouter } from '@/routes/router'
import { useBackendStore } from '@/stores/backend'
import { useSettingsStore } from '@/stores/settings'
import { useTaskStore } from '@/stores/tasks'

async function renderAt(path: string) {
  const router = createAppRouter(createMemoryHistory({ initialEntries: [path] }))
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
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
    await renderAt('/start')
    expect(currentLink()).toEqual(['Start'])
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Start')

    await userEvent.click(screen.getByRole('link', { name: 'Settings' }))
    expect(currentLink()).toEqual(['Settings'])
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Settings')
  })

  it('opens the start page from the root', async () => {
    await renderAt('/')
    expect(currentLink()).toEqual(['Start'])
  })
})

describe('status in the title bar', () => {
  it('says the backend is starting, and that it stopped', async () => {
    await renderAt('/generate')
    const bar = screen.getByRole('region', { name: 'Status' })
    expect(bar).toHaveTextContent('Starting')
    act(() => useBackendStore.getState().setExited(1))
    expect(bar).toHaveTextContent('Backend not running')
    expect(bar).not.toHaveTextContent('Ready')
  })

  it('says ready until a task runs, then stops it', async () => {
    const cancel = vi.spyOn(api, 'cancelTask').mockResolvedValue(undefined)
    await renderAt('/generate')
    // The pill's device details are not what this checks.
    const offline = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(
        (async () => new Response(null, { status: 404 })) as unknown as typeof fetch,
      )
    act(() => useBackendStore.getState().setReady(MOCK_ENDPOINT))
    const bar = screen.getByRole('region', { name: 'Status' })
    expect(bar).toHaveTextContent('Ready')

    act(() => {
      useTaskStore
        .getState()
        .apply({ task_id: 'a', kind: 'train', event: 'progress', step: 50, total: 200, loss: 0.4 })
    })
    expect(bar).toHaveTextContent('LoRA training')
    expect(bar).toHaveTextContent('50 / 200 steps · loss 0.400')

    await userEvent.click(within(bar).getByRole('button'))
    await userEvent.click(await screen.findByRole('button', { name: 'Save and stop' }))
    expect(cancel).toHaveBeenCalledWith('a')
    expect(bar).toHaveTextContent('Stopping')
    cancel.mockRestore()
    offline.mockRestore()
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
        message: { key: 'api.unknown_lora_model', params: { id: 'yui' } },
      })
    })
    expect(await screen.findAllByText('No such LoRA model: yui')).not.toHaveLength(0)
  })
})

describe('a page that fails to render', () => {
  it('is replaced inside the shell, copies its details and renders again on request', async () => {
    const caught = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const router = createAppRouter(createMemoryHistory({ initialEntries: ['/start'] }))
    const options = router.routesByPath['/settings']!.options
    const page = options.component
    let broken = true
    options.component = () => {
      if (broken) throw new Error('Rendered more hooks than during the previous render')
      return <h1>Recovered</h1>
    }
    try {
      render(
        <QueryClientProvider client={new QueryClient()}>
          <RouterProvider router={router} />
        </QueryClientProvider>,
      )
      const user = userEvent.setup()
      await user.click(await screen.findByRole('link', { name: 'Settings' }))
      const panel = await screen.findByRole('alert')
      expect(panel).toHaveTextContent('This page could not be shown')
      expect(currentLink()).toEqual(['Settings'])
      expect(screen.getByRole('region', { name: 'Status' })).toBeInTheDocument()

      await user.click(within(panel).getByRole('button', { name: 'Copy details' }))
      expect(await navigator.clipboard.readText()).toContain('Rendered more hooks')

      broken = false
      await user.click(within(panel).getByRole('button', { name: 'Reload this page' }))
      expect(await screen.findByRole('heading', { name: 'Recovered' })).toBeInTheDocument()
    } finally {
      options.component = page
      caught.mockRestore()
      warned.mockRestore()
    }
  })
})

describe('theme button', () => {
  it('switches to the other theme than the one on screen', async () => {
    useSettingsStore.setState({ theme: 'system' })
    document.documentElement.dataset.theme = 'light'
    await renderAt('/start')
    await userEvent.click(screen.getByRole('button', { name: 'Switch to the dark theme' }))
    expect(useSettingsStore.getState().theme).toBe('dark')

    // The button follows the attribute, which the appearance sync sets in the app.
    await act(async () => {
      document.documentElement.dataset.theme = 'dark'
      await Promise.resolve()
    })
    expect(
      await screen.findByRole('button', { name: 'Switch to the light theme' }),
    ).toBeInTheDocument()
    await act(async () => {
      delete document.documentElement.dataset.theme
      await Promise.resolve()
    })
    useSettingsStore.setState({ theme: 'system' })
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
