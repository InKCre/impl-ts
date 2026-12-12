import { computed, onUnmounted, ref, shallowRef } from 'vue'
import { errorMessage } from '@/utils/format'
import { useI18n } from 'vue-i18n'
import {
  ExtensionParticipationModel,
  listGitHubExtensionReleases,
  PeerOutcomeUnknown,
  type NativeDistribution,
  type Peer,
} from '@inkcre/core'
import { RegistryReleaseError, sortPublishedReleases } from '@inkcre/extension-runtime-web'
import { captureExtensionHost, getExtensionRegistry, isCompatibleWithCurrentWebSdk } from '@/core'
import { selectExtensionPeerVersion } from '@/extension-peer-control'
import type { ExtensionCardData, useExtensionPeerRuntime } from './use-extension-peer-runtime'

export function useExtensionVersionDialog(options: {
  data: ExtensionCardData
  runtime: ReturnType<typeof useExtensionPeerRuntime>
}) {
  const { t } = useI18n()
  const { data, runtime } = options
  const selectedPeer = shallowRef<Peer | null>(null)
  const versionOpen = ref(false)
  const versionLoading = ref(false)
  const versionModel = ref('')
  const distributionModel = ref<NativeDistribution>('module_federation')
  const versionOptions = ref<{ label: string; value: string }[]>([])
  const versionError = ref('')
  const selectionSource = ref<string | null>(null)
  const distributionOptions = computed(() =>
    selectedPeer.value
      ? runtime.supportedFormats(selectedPeer.value).map((format) => ({
          label: runtime.distributionLabel(format),
          value: format,
        }))
      : []
  )
  let versionRequest = 0
  onUnmounted(() => {
    versionRequest += 1
  })

  async function openVersion(peer: Peer): Promise<void> {
    selectedPeer.value = peer
    versionModel.value = ''
    distributionModel.value =
      runtime.pins.get(peer.id)?.distribution ??
      runtime.supportedFormats(peer)[0] ??
      'module_federation'
    versionOpen.value = true
    await loadVersions()
  }

  async function loadVersions(): Promise<void> {
    const request = ++versionRequest
    const distribution = distributionModel.value
    const peerId = selectedPeer.value?.id
    const previous = peerId ? runtime.pins.get(peerId) : undefined
    const source = previous?.source_repository ?? null
    selectionSource.value = source
    versionLoading.value = true
    versionOptions.value = []
    versionError.value = ''
    if (distribution !== 'python' && distribution !== 'module_federation') {
      versionError.value = t('extension.managedByPeer')
      versionLoading.value = false
      return
    }
    const readPublished = async (format: 'python' | 'module_federation') => {
      try {
        const catalog = await getExtensionRegistry().getExtension(data.extension.name, format)
        const releases = sortPublishedReleases(catalog.releases ?? [])
        if (request === versionRequest) runtime.publishedFormats[format] = releases.length > 0
        return releases
      } catch (error) {
        if (error instanceof RegistryReleaseError && error.status === 404) {
          if (request === versionRequest) runtime.publishedFormats[format] = false
          return []
        }
        if (request === versionRequest) delete runtime.publishedFormats[format]
        throw error
      }
    }
    try {
      const releases = source
        ? (await listGitHubExtensionReleases(source)).filter(
            (release) =>
              release.name === data.extension.name && release.distribution === distribution
          )
        : await readPublished(distribution)
      if (request !== versionRequest) return
      const local = peerId === data.currentPeerId
      const choices = local ? releases.filter(isCompatibleWithCurrentWebSdk) : releases
      const versions = choices.map(({ version }) => version)
      const stable = versions.find((version) => !version.includes('-'))
      versionOptions.value = versions.map((value) => ({
        value,
        label:
          local && value === stable ? t('extension.recommendedVersion', { version: value }) : value,
      }))
      const pinned = previous?.distribution === distribution ? previous.version : undefined
      versionModel.value =
        versions.find((version) => version === pinned) ?? stable ?? versions[0] ?? ''
      if (releases.length && !versions.length)
        versionError.value = t('extension.noCompatibleVersion')
      if (!source && !releases.length) {
        const other = distribution === 'python' ? 'module_federation' : 'python'
        if (runtime.publishedFormats[other] === undefined) await readPublished(other)
      }
    } catch (error) {
      if (request === versionRequest) versionError.value = errorMessage(error)
    } finally {
      if (request === versionRequest) versionLoading.value = false
    }
  }

  async function saveVersion(): Promise<void> {
    const peer = selectedPeer.value
    if (!peer || !versionModel.value || versionLoading.value || runtime.busyPeer) return
    const distribution = distributionModel.value
    const version = versionModel.value
    const sourceRepository = selectionSource.value
    const name = data.extension.name
    const { meta, isCurrent } = captureExtensionHost()
    const pickerRequest = versionRequest
    const ownsSelection = () =>
      isCurrent() &&
      versionOpen.value &&
      versionRequest === pickerRequest &&
      selectedPeer.value?.id === peer.id &&
      distributionModel.value === distribution &&
      versionModel.value === version
    const commandError = await runtime.perform(peer, (target) =>
      selectExtensionPeerVersion(target, {
        name: data.extension.name,
        nickname: data.extension.nickname ?? data.extension.name,
        releases: getExtensionRegistry(),
        version,
        sourceRepository: sourceRepository ?? undefined,
        distribution,
      })
    )
    if (!ownsSelection()) return
    if (!commandError) {
      versionOpen.value = false
    } else if (commandError instanceof PeerOutcomeUnknown) {
      try {
        const observed = await ExtensionParticipationModel.readForConnection(meta, peer.id, name)
        if (
          ownsSelection() &&
          observed?.distribution === distribution &&
          observed.version === version &&
          (observed.source_repository ?? null) === sourceRepository
        ) {
          versionOpen.value = false
        }
      } catch {}
    }
  }

  return {
    selectedPeer,
    versionOpen,
    versionLoading,
    versionModel,
    distributionModel,
    versionOptions,
    versionError,
    distributionOptions,
    openVersion,
    loadVersions,
    saveVersion,
  }
}
