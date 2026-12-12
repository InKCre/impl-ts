import { computed, ref, onMounted, onUnmounted } from 'vue'
import { collectionMessage } from './messages'
import type { CollectionStatus } from './runtime'
import type { CollectionSettings } from './store'

export function useAction(afterSuccess?: () => Promise<void>) {
  const error = ref('')
  const feedback = ref('')
  const busy = ref(false)
  async function action(work: () => Promise<unknown>, result = '') {
    if (busy.value) return
    busy.value = true
    error.value = ''
    feedback.value = ''
    try {
      await work()
      feedback.value = result
      await afterSuccess?.()
    } catch (failure) {
      error.value = failure instanceof Error ? failure.message : String(failure)
    } finally {
      busy.value = false
    }
  }
  return { busy, error, feedback, action }
}

export function useCollectionStatus() {
  const status = ref<CollectionStatus>()
  const currentConnection = computed(() =>
    status.value?.connections.find(
      (target) => target.id === status.value?.config.activeConnectionId
    )
  )
  async function refresh() {
    status.value = await collectionMessage({ type: 'collection-status' })
  }
  const actions = useAction(refresh)
  function updateSettings(patch: Partial<CollectionSettings>, message?: string) {
    const current = status.value
    if (!current) return
    const settings = { ...current.config, ...patch }
    return actions.action(
      () => collectionMessage({ type: 'collection-settings', settings }),
      message
    )
  }
  let timer: ReturnType<typeof setInterval>
  onMounted(() => {
    const poll = () =>
      void refresh().catch((failure: unknown) => {
        actions.error.value = String(failure)
      })
    poll()
    timer = setInterval(poll, 3000)
  })
  onUnmounted(() => clearInterval(timer))
  return { status, currentConnection, ...actions, updateSettings }
}
export const deliveryLabels = {
  pending: '已在本机等待发送',
  sending: '正在发送或核对结果',
  blocked: '需要处理',
  confirmed: '已保存到信息库',
}
