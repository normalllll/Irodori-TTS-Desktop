import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { BASE_MODEL, type GenerationSettings, type ParsedItem } from '@/api/generation'
import { upgradeGenerateState } from '@/stores/upgrade'
import type { SourceMode, Stash } from './settings'

export interface BatchState {
  format: 'lines' | 'csv' | 'tsv'
  text: string
  /** An imported file; it is read instead of the pasted text. */
  path: string | null
  taskId: string | null
  /** The ids of the records that existed before the run, to tell its own apart. */
  before: string[]
  items: ParsedItem[]
}

export interface GenerateState {
  loraModelId: string
  text: string
  modes: Record<string, SourceMode>
  stashes: Record<string, Stash>
  /**
   * Each edited LoRA model's settings. Fields are drawn from here: it changes within the keystroke,
   * which the query cache does not, and a controlled field would lose its cursor.
   */
  drafts: Record<string, GenerationSettings>
  /** The running generation. */
  taskId: string | null
  /** The record shown in the output section; `null` is the newest. */
  outputId: string | null
  /** Why the last generation did not happen. */
  error: string | null
  batch: BatchState
  setLoraModel: (loraModelId: string) => void
  setText: (text: string) => void
  setMode: (loraModelId: string, mode: SourceMode) => void
  setBatch: (patch: Partial<BatchState>) => void
}

export const GENERATE_KEY = 'irodori.generate'

export const EMPTY_BATCH: BatchState = {
  format: 'lines',
  text: '',
  path: null,
  taskId: null,
  before: [],
  items: [],
}

export const useGenerateStore = create<GenerateState>()(
  persist(
    (set) => ({
      loraModelId: BASE_MODEL,
      text: '',
      modes: {},
      stashes: {},
      drafts: {},
      taskId: null,
      outputId: null,
      error: null,
      batch: EMPTY_BATCH,
      setLoraModel: (loraModelId) => set({ loraModelId, error: null }),
      setText: (text) => set({ text }),
      setMode: (loraModelId, mode) =>
        set((state) => ({ modes: { ...state.modes, [loraModelId]: mode } })),
      setBatch: (patch) => set((state) => ({ batch: { ...state.batch, ...patch } })),
    }),
    {
      name: GENERATE_KEY,
      version: 1,
      migrate: (state, version) => upgradeGenerateState(state, version) as GenerateState,
      // What is running or shown belongs to this session of the app.
      partialize: ({ loraModelId, text, modes, stashes }) => ({
        loraModelId,
        text,
        modes,
        stashes,
      }),
    },
  ),
)
