import { ref, shallowRef, watch } from 'vue'
import { Block, Relation } from '@inkcre/core'

export type Inspection<T> =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'success'; item: T }
  | { status: 'error'; error: Error }

export function useInspector<T extends Block | Relation>(
  id: () => number,
  model: { find(id: number): Promise<T | null> }
) {
  const state = shallowRef<Inspection<T>>({ status: 'loading' })
  const retry = ref(0)
  watch(
    [id, retry],
    async ([key], _, onCleanup) => {
      let stale = false
      onCleanup(() => {
        stale = true
      })
      state.value = { status: 'loading' }
      try {
        const item = await model.find(key)
        if (!stale) state.value = item ? { status: 'success', item } : { status: 'missing' }
      } catch (cause) {
        if (stale) return
        if (model === Relation) console.error('[InfoBase] Failed to inspect Relation.', cause)
        state.value = {
          status: 'error',
          error: cause instanceof Error ? cause : new Error(String(cause)),
        }
      }
    },
    { immediate: true }
  )
  return { state, retry }
}
