import { create } from 'zustand'
import type { BusyState } from '@/api/settings'

export type ExitState =
  | { phase: 'idle' }
  /** Work is running and the user has to say what happens to it. */
  | { phase: 'asking'; savesOnStop: boolean; error?: unknown }
  /** The task was asked to stop; the window closes when it has ended. */
  | { phase: 'stopping'; savesOnStop: boolean }

export const useExitStore = create<ExitState>()(() => ({ phase: 'idle' }))

export interface ExitDependencies {
  busy: () => Promise<BusyState>
  stop: () => Promise<unknown>
  close: () => Promise<unknown>
  wait?: (milliseconds: number) => Promise<unknown>
}

const POLL_MS = 500

const sleep = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

const setState = (state: ExitState) => useExitStore.setState(state, true)

/** What happens when the window is asked to close. */
export function createExitFlow({ busy, stop, close, wait = sleep }: ExitDependencies) {
  const phase = () => useExitStore.getState().phase

  /** `null` when there is no backend to ask, so nothing it runs can be waited for. */
  const ask = () => busy().catch(() => null)

  const quit = async () => {
    setState({ phase: 'idle' })
    await close()
  }

  return {
    async request(): Promise<void> {
      if (phase() !== 'idle') return
      const state = await ask()
      if (state?.busy) setState({ phase: 'asking', savesOnStop: state.saves_on_stop === true })
      else await quit()
    },
    async stopAndQuit(): Promise<void> {
      const current = useExitStore.getState()
      if (current.phase !== 'asking') return
      const { savesOnStop } = current
      setState({ phase: 'stopping', savesOnStop })
      try {
        await stop()
      } catch (error) {
        setState({ phase: 'asking', savesOnStop, error })
        return
      }
      while (phase() === 'stopping') {
        const state = await ask()
        if (!state?.busy) break
        await wait(POLL_MS)
      }
      // Cancelled while waiting: the task stops, the window stays.
      if (phase() === 'stopping') await quit()
    },
    quit,
    cancel(): void {
      setState({ phase: 'idle' })
    },
  }
}
