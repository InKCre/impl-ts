import { onScopeDispose, shallowReactive } from 'vue'

/** Only the current search can commit a page. A failed read leaves its cursor usable. */
export function useContinuation<Cursor>() {
  const state = shallowReactive({
    next: null as Cursor | null,
    loading: false,
    failed: false,
  })
  let generation = 0
  function reset(next: Cursor | null = null): void {
    generation++
    state.next = next
    state.loading = false
    state.failed = false
  }
  onScopeDispose(() => reset())

  async function advance<Page>(
    read: (position: Cursor) => Promise<Page>,
    append: (page: Page) => Cursor | null | undefined
  ): Promise<void> {
    if (state.next == null || state.loading) return
    const current = generation
    state.loading = true
    state.failed = false
    try {
      const page = await read(state.next)
      if (current === generation) state.next = append(page) ?? null
    } catch {
      if (current === generation) state.failed = true
    } finally {
      if (current === generation) state.loading = false
    }
  }
  return { state, reset, advance }
}
