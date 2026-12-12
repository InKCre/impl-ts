import { computed, ref, shallowRef } from 'vue'

export function useListRefresh(load: () => Promise<void>) {
  const request = shallowRef<Promise<void>>()
  const error = ref('')

  function refresh() {
    if (request.value) return request.value
    error.value = ''
    request.value = load()
      .catch((cause: unknown) => {
        error.value = cause instanceof Error ? cause.message : String(cause)
      })
      .finally(() => {
        request.value = undefined
      })
    return request.value
  }

  return { refresh, error, loading: computed(() => !!request.value) }
}
