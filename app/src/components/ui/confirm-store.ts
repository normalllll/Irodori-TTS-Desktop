import { create } from 'zustand'

export interface ConfirmOptions {
  title: string
  description?: string
  /** Defaults to a plain "OK". */
  confirmLabel?: string
  danger?: boolean
}

export interface ConfirmChoiceOptions extends ConfirmOptions {
  /** A choice the user can tick, off at first; when `required`, going on without it does
   * nothing and is not offered. */
  option?: { label: string; required?: boolean }
}

export interface ConfirmAnswer {
  confirmed: boolean
  option: boolean
}

export interface ConfirmRequest extends ConfirmChoiceOptions {
  id: number
  resolve: (answer: ConfirmAnswer) => void
}

/** Questions waiting for an answer, oldest first. */
export const useConfirmStore = create<{ queue: ConfirmRequest[] }>()(() => ({ queue: [] }))

let nextId = 0

/** Asks the user, with a choice beside the question. */
export function confirmWithOption(options: ConfirmChoiceOptions): Promise<ConfirmAnswer> {
  return new Promise((resolve) => {
    nextId += 1
    const request = { ...options, id: nextId, resolve }
    useConfirmStore.setState(({ queue }) => ({ queue: [...queue, request] }))
  })
}

/** Asks the user; resolves `false` when the dialog is cancelled or dismissed. */
export const confirm = async (options: ConfirmOptions): Promise<boolean> =>
  (await confirmWithOption(options)).confirmed
