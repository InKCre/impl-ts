import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  watch,
  type Component,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { toast } from '@/components/toast/toast'
import {
  ExtensionParticipationModel,
  type ExtensionParticipation,
  type ExtensionRuntimeStatus,
  type InstalledExtension,
  type NativeDistribution,
  type Peer,
} from '@inkcre/core'
import { manageExtensionOnPeer } from '@inkcre/extension-runtime-web'
import {
  extensionHostRestoreState,
  extensionHostConnectionReady,
  type AppExtensionManager,
  captureExtensionHost,
  getExtensionSetupContribution,
  startExtensionHost,
} from '@/core'
import {
  extensionPeerControlMode,
  observeExtensionPeer,
  setExtensionPeerEnabled,
} from '@/extension-peer-control'

export interface ExtensionCardData {
  extension: InstalledExtension
  participations: ExtensionParticipation[]
  peers: Peer[]
  livePeerIds: ReadonlySet<string>
  currentPeerId: string
}

export function useExtensionPeerRuntime(options: {
  data: ExtensionCardData
  onParticipationChanged: () => void
}) {
  const { t } = useI18n()
  const { data } = options
  const statuses = ref<Record<string, ExtensionRuntimeStatus | null>>({})
  const formats = ref<Record<string, NativeDistribution[]>>({})
  const errors = ref<Record<string, string>>({})
  const busyPeer = ref('')
  const refreshing = ref(false)
  const publishedFormats = ref<Partial<Record<NativeDistribution, boolean>>>({})
  const setupContribution = shallowRef(getExtensionSetupContribution(data.extension.name))

  const knownPublishedFormats = computed(() =>
    (['python', 'module_federation'] as const).filter((format) => publishedFormats.value[format])
  )

  const pins = computed(() => new Map(data.participations.map((pin) => [pin.peer_id, pin])))
  const rows = computed(() =>
    data.peers.map((peer) => ({
      peer,
      pin: pins.value.get(peer.id),
      status: statuses.value[peer.id] ?? null,
    }))
  )

  let runtimeRequest = 0
  let active = true
  onUnmounted(() => {
    active = false
    runtimeRequest += 1
  })

  async function refreshCard(): Promise<void> {
    publishedFormats.value = {}
    await refreshRuntime()
  }

  async function refreshRuntime(): Promise<void> {
    const request = ++runtimeRequest
    refreshing.value = true
    const { host, isCurrent } = captureExtensionHost()
    const ownsRefresh = () => request === runtimeRequest && isCurrent()
    try {
      if (extensionHostConnectionReady.value && extensionHostRestoreState.value !== 'failed') {
        await startExtensionHost().catch(() => {})
      }
      if (!ownsRefresh()) return
      await Promise.all(
        data.peers.map(async (peer) => {
          try {
            const result = await observeExtensionPeer({
              name: data.extension.name,
              peer,
              currentPeerId: data.currentPeerId,
              livePeerIds: data.livePeerIds,
              manager: host,
            })
            if (!ownsRefresh()) return
            formats.value[peer.id] = result.supported_distributions
            statuses.value[peer.id] = result.status
            delete errors.value[peer.id]
          } catch (error) {
            if (!ownsRefresh()) return
            statuses.value[peer.id] = null
            errors.value[peer.id] = error instanceof Error ? error.message : String(error)
          }
        })
      )
      if (ownsRefresh())
        setupContribution.value = getExtensionSetupContribution(data.extension.name)
    } finally {
      if (request === runtimeRequest) refreshing.value = false
    }
  }

  function currentHostRestoring(peer: Peer): boolean {
    return peer.id === data.currentPeerId && extensionHostRestoreState.value === 'restoring'
  }

  async function perform(
    peer: Peer,
    operation: (host: AppExtensionManager) => Promise<unknown>
  ): Promise<Error | null> {
    if (busyPeer.value) return null
    busyPeer.value = peer.id
    runtimeRequest += 1
    delete errors.value[peer.id]
    let operationError: Error | null = null
    const { host, isCurrent } = captureExtensionHost()
    const ownsOperation = () => active && isCurrent()
    try {
      if (currentHostRestoring(peer)) await startExtensionHost().catch(() => {})
      if (!ownsOperation()) return null
      await operation(host)
    } catch (error) {
      operationError = error instanceof Error ? error : new Error(String(error))
    } finally {
      if (ownsOperation()) options.onParticipationChanged()
      try {
        if (ownsOperation()) await refreshRuntime()
      } finally {
        if (operationError && ownsOperation()) errors.value[peer.id] = operationError.message
        busyPeer.value = ''
      }
    }
    return operationError
  }

  async function togglePeer(peer: Peer, enabled: boolean): Promise<void> {
    if (!enabled && peer.id === data.currentPeerId) await closeSetup()
    await perform(peer, (manager) =>
      setExtensionPeerEnabled({
        name: data.extension.name,
        peer,
        currentPeerId: data.currentPeerId,
        livePeerIds: data.livePeerIds,
        enabled,
        manager,
      })
    )
  }

  async function removePeer(peer: Peer): Promise<void> {
    const error = await perform(peer, async (manager) => {
      if (peer.id === data.currentPeerId) return manager.uninstall(data.extension.name, peer.id)
      if (extensionPeerControlMode(peer, data.currentPeerId, data.livePeerIds) === 'remote-host') {
        await manageExtensionOnPeer(peer.id, {
          action: 'unselect',
          extension: data.extension.name,
        })
        return
      }
      const pin = await ExtensionParticipationModel.get(peer.id, data.extension.name)
      if (pin) await pin.remove()
    })
    if (!error) toast.success(t('extension.uninstallSuccess'))
  }

  const setupComponent = shallowRef<Component | null>(null)

  function openSetup(): void {
    setupComponent.value = setupContribution.value?.component ?? null
  }

  async function closeSetup(): Promise<void> {
    setupComponent.value = null
    await nextTick()
  }

  function distributionLabel(distribution: NativeDistribution | null): string {
    return distribution === 'python'
      ? 'Python'
      : distribution === 'module_federation'
        ? 'Module Federation'
        : distribution === 'swift_bundled'
          ? 'Swift (bundled)'
          : (distribution ?? t('extension.distributionUnknown'))
  }

  function supportedFormats(peer: Peer): NativeDistribution[] {
    if (peer.id === data.currentPeerId) return ['module_federation']
    const observed = formats.value[peer.id]
    if (observed?.length) return observed
    const previous = pins.value.get(peer.id)
    return previous?.distribution ? [previous.distribution] : []
  }

  function statusText(pin: ExtensionParticipation, status: ExtensionRuntimeStatus | null): string {
    if (status?.restart_required)
      return [
        status.loaded_version
          ? t('extension.runningVersion', { version: status.loaded_version })
          : null,
        t('extension.restartRequired'),
      ]
        .filter(Boolean)
        .join(' · ')
    if (status?.running && status.loaded_version)
      return t('extension.runningVersion', { version: status.loaded_version })
    if (pin.distribution === null) return t('extension.needsVersionSelection')
    if (!status) return t('extension.runtimeUnknown')
    if (status.error) return t('extension.startFailed')
    return t('extension.notRunning')
  }

  function noPublishedDistributionForPeer(peer: Peer): boolean {
    const supported = supportedFormats(peer)
    return (
      supported.length > 0 && supported.every((format) => publishedFormats.value[format] === false)
    )
  }

  watch(() => data.livePeerIds, refreshRuntime)
  watch(extensionHostRestoreState, (state) => {
    if (state === 'restored' || state === 'failed') void refreshRuntime()
  })
  onMounted(refreshRuntime)

  return {
    pins,
    errors,
    busyPeer,
    refreshing,
    publishedFormats,
    knownPublishedFormats,
    setupContribution,
    setupComponent,
    rows,
    refreshCard,
    currentHostRestoring,
    perform,
    togglePeer,
    removePeer,
    openSetup,
    closeSetup,
    distributionLabel,
    supportedFormats,
    statusText,
    noPublishedDistributionForPeer,
  }
}
