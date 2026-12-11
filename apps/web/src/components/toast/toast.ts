import { reactive, readonly } from 'vue'

export type ToastKind = 'info' | 'success' | 'error'

export interface ToastItem {
  id: number
  kind: ToastKind
  message: string
  durationMs: number
}

interface ToastState {
  items: ToastItem[]
}

const DEFAULT_DURATION_MS = 3000
const ERROR_DURATION_MS = 6000

const state = reactive<ToastState>({ items: [] })
let nextId = 1
const timers = new Map<number, ReturnType<typeof setTimeout>>()

function dismiss(id: number): void {
  const index = state.items.findIndex((item) => item.id === id)
  if (index >= 0) state.items.splice(index, 1)
  const timer = timers.get(id)
  if (timer) {
    clearTimeout(timer)
    timers.delete(id)
  }
}

function push(kind: ToastKind, message: string, durationMs?: number): number {
  const id = nextId++
  const autoDismissAfterMs =
    durationMs ?? (kind === 'error' ? ERROR_DURATION_MS : DEFAULT_DURATION_MS)
  state.items.push({ id, kind, message, durationMs: autoDismissAfterMs })
  if (autoDismissAfterMs > 0) {
    timers.set(
      id,
      setTimeout(() => dismiss(id), autoDismissAfterMs)
    )
  }
  return id
}

export const toasts = readonly(state.items)

export const toast = {
  info: (message: string, durationMs?: number) => push('info', message, durationMs),
  success: (message: string, durationMs?: number) => push('success', message, durationMs),
  error: (message: string, durationMs?: number) => push('error', message, durationMs),
  dismiss,
}
