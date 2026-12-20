import { computed } from 'vue'
import { computedAsync } from '@vueuse/core'
import { useQuery } from '@tanstack/vue-query'
import { LexicalRetrievalManager, type CompactLexicalRecallResult } from '@inkcre/core'

type Recall<T> =
  | { status: 'idle' | 'loading' }
  | { status: 'success'; items: T[] }
  | { status: 'error'; error: Error }

export function useLexicalRecall<T>(
  text: () => string,
  present: (result: CompactLexicalRecallResult) => Promise<T[]>
) {
  const query = computed(text)
  const search = useQuery({
    queryKey: ['recall', 'lexical', query],
    enabled: () => !!query.value,
    queryFn: () => LexicalRetrievalManager.retrieveCompactRecall({ query: query.value, limit: 20 }),
    shallow: true,
    gcTime: 0,
  })

  const state = computedAsync<Recall<T>>(
    async () => {
      if (!query.value) return { status: 'idle' }
      if (search.error.value) return { status: 'error', error: search.error.value }
      if (search.isFetching.value || !search.data.value) return { status: 'loading' }
      try {
        return { status: 'success', items: await present(search.data.value) }
      } catch (cause) {
        return { status: 'error', error: cause instanceof Error ? cause : new Error(String(cause)) }
      }
    },
    { status: 'idle' },
    { flush: 'pre' }
  )
  return { state, refetch: search.refetch }
}
