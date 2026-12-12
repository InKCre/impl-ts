import { computed, reactive, ref, shallowRef } from 'vue'
import { errorMessage } from '@/utils/format'

export function useListRefresh<Args extends unknown[]>(load: (...args: Args) => Promise<void>) {
  const request = shallowRef<Promise<void>>()
  const error = ref('')

  function refresh(...args: Args) {
    if (request.value) return request.value
    error.value = ''
    request.value = load(...args)
      .catch((cause: unknown) => {
        error.value = errorMessage(cause)
      })
      .finally(() => {
        request.value = undefined
      })
    return request.value
  }

  return reactive({ refresh, error, loading: computed(() => !!request.value) })
}
