import { computed, reactive, nextTick, ref, shallowRef, watch, type Component } from 'vue'
import { useQueries, useQueryClient } from '@tanstack/vue-query'
import { runtimeQuery, extensionsQuery } from '@/queries/extensions'
import { errorMessage } from '@/utils/format'
import { useI18n } from 'vue-i18n'
import { toast } from '@/components/toast/toast'
import {
  type ExtensionInstallation,
  type ExtensionRuntimeStatus,
  type ExtensionModel,
  type NativeDistribution,
  type Peer,
} from '@inkcre/core'
import {
  extensionHostRestoreState,
  getExtensionHost,
  captureExtensionHost,
  getExtensionSetupContribution,
  startExtensionHost,
} from '@/core'
import {
  extensionTarget,
  type ExtensionTarget,
  removeExtensionFromPeer,
  setExtensionPeerEnabled,
} from '@/extension-peer-control'

const distributionLabels = new Map([
  ['python', 'Python'],
  ['module_federation', 'Module Federation'],
  ['swift_bundled', 'Swift (bundled)'],
])

export interface ExtensionCardData {
  extension: ExtensionModel
  installations: Readonly<Record<string, ExtensionInstallation>>
  peers: Peer[]
  livePeerIds: ReadonlySet<string>
  currentPeerId: string
}

export function useExtensionPeerRuntime(data: ExtensionCardData) {
  const { t } = useI18n()
  const client = useQueryClient()
  const name = data.extension.name
  const queries = computed(() =>
    data.peers.map((peer) =>
      runtimeQuery(
        name,
        extensionTarget(peer, data.currentPeerId, data.livePeerIds, getExtensionHost())
      )
    )
  )
  const observations = useQueries({ queries })
  const refreshing = computed(() => observations.value.some((query) => query.isFetching))
  const byPeer = computed(
    () => new Map(data.peers.map((peer, index) => [peer.id, observations.value[index]]))
  )
  const errors = ref<Partial<Record<string, string>>>({})
  const busyPeer = ref('')
  const setupContribution = shallowRef(getExtensionSetupContribution(data.extension.name))

  const rows = computed(() =>
    data.peers.map((peer) => {
      const pin = data.installations[peer.id]
      const observation = byPeer.value.get(peer.id)
      const status = observation?.error ? null : observation?.data?.statuses.get(name)
      return {
        peer,
        pin,
        status,
        canDisable: pin?.enabled || status?.running,
        error: errorFor(peer.id) || status?.error,
        restoring: currentHostRestoring(peer),
      }
    })
  )

  function errorFor(id: string) {
    const error = byPeer.value.get(id)?.error
    return errors.value[id] ?? (error && errorMessage(error))
  }

  function refreshCard() {
    errors.value = {}
    void client.resetQueries({ queryKey: ['published', name] })
    for (const query of queries.value) void client.invalidateQueries(query)
  }

  function currentHostRestoring(peer: Peer): boolean {
    return peer.id === data.currentPeerId && extensionHostRestoreState.value === 'restoring'
  }

  async function perform(
    peer: Peer,
    operation: (target: ExtensionTarget) => Promise<unknown>
  ): Promise<Error | null> {
    if (busyPeer.value) return null
    busyPeer.value = peer.id
    delete errors.value[peer.id]
    const { host, isCurrent } = captureExtensionHost()
    const target = extensionTarget(peer, data.currentPeerId, data.livePeerIds, host)
    const affected = runtimeQuery(name, target)
    try {
      if (currentHostRestoring(peer)) await startExtensionHost().catch(() => {})
      if (!isCurrent()) return new Error(t('common.saveFailed'))
      await operation(target)
      return null
    } catch (error) {
      errors.value[peer.id] = errorMessage(error)
      return error instanceof Error ? error : new Error(String(error))
    } finally {
      if (isCurrent()) {
        // Another card can start a shared status read while this command is in flight.
        await client.cancelQueries(affected)
        await Promise.all([
          client.invalidateQueries(extensionsQuery),
          client.invalidateQueries(affected),
        ])
      }
      busyPeer.value = ''
    }
  }

  async function togglePeer(peer: Peer, enabled: boolean): Promise<void> {
    if (!enabled && peer.id === data.currentPeerId) await closeSetup()
    await perform(peer, (selected) =>
      setExtensionPeerEnabled(selected, data.extension.name, enabled)
    )
  }

  async function removePeer(peer: Peer): Promise<void> {
    const error = await perform(peer, (selected) =>
      removeExtensionFromPeer(selected, data.extension.name)
    )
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
    return distribution === null
      ? t('extension.distributionUnknown')
      : (distributionLabels.get(distribution) ?? distribution)
  }

  function supportedFormats(peer: Peer): NativeDistribution[] {
    if (peer.id === data.currentPeerId) return ['module_federation']
    const observed = byPeer.value.get(peer.id)?.data?.supported_distributions
    if (observed?.length) return observed
    const previous = data.installations[peer.id]
    return previous?.distribution ? [previous.distribution] : []
  }

  function statusText(
    pin: ExtensionInstallation,
    status: ExtensionRuntimeStatus | null | undefined
  ): string {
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

  watch(observations, () => {
    setupContribution.value = getExtensionSetupContribution(name)
  })

  return reactive({
    errorFor,
    busyPeer,
    refreshing,
    setupContribution,
    setupComponent,
    rows,
    refreshCard,
    perform,
    togglePeer,
    removePeer,
    openSetup,
    closeSetup,
    distributionLabel,
    supportedFormats,
    statusText,
  })
}
