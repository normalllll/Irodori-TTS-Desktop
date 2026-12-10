import type { TaskEvent } from '@/api/types'

export interface SimulatorOptions {
  total?: number
  stepSize?: number
  interval?: number
  /** Ticks without a task between two runs. */
  idleTicks?: number
}

type Listener = (event: TaskEvent) => void

/** Replays an endless series of training tasks, one tick at a time. */
export function createTaskSimulator({
  total = 400,
  stepSize = 10,
  interval = 500,
  idleTicks = 8,
}: SimulatorOptions = {}) {
  const listeners = new Set<Listener>()
  let timer: ReturnType<typeof setInterval> | undefined
  let run = 0
  let step = 0
  let idle = 0
  let active = false

  const emit = (event: string, fields: Record<string, unknown> = {}) => {
    const message: TaskEvent = { task_id: `mock-${run}`, kind: 'train', event, ...fields }
    listeners.forEach((listener) => listener(message))
  }

  const checkpoint = () => `checkpoints/step-${step}`

  const finish = (status: 'completed' | 'stopped') => {
    active = false
    idle = 0
    emit('result', { result: { status } })
  }

  const tick = () => {
    if (!active) {
      idle += 1
      if (run > 0 && idle < idleTicks) return
      run += 1
      step = 0
      active = true
      emit('running', { step, total })
      return
    }
    step = Math.min(total, step + stepSize)
    emit('progress', {
      step,
      total,
      loss: 0.4 + 0.25 * Math.exp(-step / 120),
      lr: 1e-4,
      samples_per_second: 2.5,
    })
    if (step === total / 2 || step === total) {
      emit('saving', { step })
      emit('saved', { step, checkpoint: checkpoint() })
    }
    if (step === total) finish('completed')
  }

  return {
    subscribe(listener: Listener): () => void {
      listeners.add(listener)
      timer ??= setInterval(tick, interval)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          clearInterval(timer)
          timer = undefined
        }
      }
    },
    cancel(taskId: string): boolean {
      if (!active || taskId !== `mock-${run}`) return false
      emit('stopped', { step, checkpoint: checkpoint() })
      finish('stopped')
      return true
    },
  }
}
