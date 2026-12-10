import { create } from 'zustand'

export interface ConfirmOptions {
  title: string
  description?: string
  /** Defaults to a plain "OK". */
  confirmLabel?: string
  danger?: boolean
}

export interface ConfirmRequest extends ConfirmOptions {
  id: number
  resolve: (confirmed: boolean) => void
}

/** Questions waiting for an answer, oldest first. */
export const useConfirmStore = create<{ queue: ConfirmRequest[] }>()(() => ({ queue: [] }))

let nextId = 0

/** Asks the user; resolves `false` when the dialog is cancelled or dismissed. */
export function confirm(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    nextId += 1
    const request = { ...options, id: nextId, resolve }
    useConfirmStore.setState(({ queue }) => ({ queue: [...queue, request] }))
  })
}
