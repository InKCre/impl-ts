import { computed, reactive, ref, shallowRef, watch } from 'vue'
import { useQuery, useQueryClient } from '@tanstack/vue-query'
import { extensionsQuery, githubReleasesQuery } from '@/queries/extensions'
import { errorMessage } from '@/utils/format'
import { useI18n } from 'vue-i18n'
import {
  ExtensionParticipationModel,
  type ExtensionInstallation,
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
  const client = useQueryClient()
  const { data, runtime } = options
  const { name } = data.extension
  const selection = shallowRef<{ peer: Peer; pin?: ExtensionInstallation }>()
  const selectedPeer = computed(() => selection.value?.peer)
  const versionOpen = computed({
    get: () => !!selection.value,
    set: (open) => {
      if (!open) selection.value = undefined
    },
  })
  const distributionModel = ref<NativeDistribution>('module_federation')
  const source = computed(() => selection.value?.pin?.source_repository ?? undefined)
  const distributionOptions = computed(() =>
    selectedPeer.value
      ? runtime.supportedFormats(selectedPeer.value).map((format) => ({
          label: runtime.distributionLabel(format),
          value: format,
        }))
      : []
  )

  function openVersion(peer: Peer) {
    const pin = data.installations[peer.id]
    distributionModel.value =
      pin?.distribution ?? runtime.supportedFormats(peer)[0] ?? 'module_federation'
    selection.value = { peer, pin }
  }

  function catalog(format: 'python' | 'module_federation') {
    return reactive(
      useQuery({
        queryKey: ['published', name, format],
        enabled: () => versionOpen.value && !source.value && distributionModel.value === format,
        gcTime: 0,
        async queryFn() {
          try {
            const result = await getExtensionRegistry().getExtension(name, format)
            return sortPublishedReleases(result.releases ?? [])
          } catch (error) {
            if (error instanceof RegistryReleaseError && error.status === 404) return []
            throw error
          }
        },
      })
    )
  }

  const python = catalog('python')
  const web = catalog('module_federation')
  const github = reactive(useQuery(() => githubReleasesQuery(source.value)))
  const catalogs = new Map([
    ['python', python],
    ['module_federation', web],
  ])
  const current = computed(() => catalogs.get(distributionModel.value))
  const other = computed(() => (current.value === python ? web : python))
  const available = (format: string) => {
    const query = catalogs.get(format)
    return query?.isSuccess ? query.data.length > 0 : undefined
  }
  const knownPublishedFormats = computed(() => [...catalogs.keys()].filter(available))
  const missing = computed(() => !source.value && available(distributionModel.value) === false)
  watch(missing, (empty) => {
    if (empty && !other.value.data) void other.value.refetch()
  })
  function unavailable(peer: Peer) {
    const formats = runtime.supportedFormats(peer)
    return formats.length > 0 && formats.every((format) => available(format) === false)
  }

  const active = computed(() => (source.value ? github : current.value))
  const versionLoading = computed(
    () => active.value?.isFetching || (missing.value && other.value.isFetching)
  )
  const versionModel = ref('')
  const choices = computed(() => {
    const distribution = distributionModel.value
    const releases = source.value
      ? (github.data ?? []).filter(
          (item) => item.name === name && item.distribution === distribution
        )
      : (current.value?.data ?? [])
    const local = selectedPeer.value?.id === data.currentPeerId
    const versions = releases
      .filter((item) => !local || isCompatibleWithCurrentWebSdk(item))
      .map(({ version }) => version)
    const stable = versions.find((version) => !version.includes('-'))
    const pin = selection.value?.pin
    const pinned = pin?.distribution === distribution ? pin.version : undefined
    return {
      initial: versions.find((version) => version === pinned) ?? stable ?? versions[0] ?? '',
      incompatible: releases.length > 0 && !versions.length,
      options: versions.map((value) => ({
        value,
        label:
          local && value === stable ? t('extension.recommendedVersion', { version: value }) : value,
      })),
    }
  })
  watch([selection, distributionModel, () => choices.value.initial], () => {
    versionModel.value = choices.value.initial
  })
  const versionError = computed(() => {
    if (!current.value) return t('extension.managedByPeer')
    const error = active.value?.error ?? (missing.value && other.value.error)
    if (error) return errorMessage(error)
    return choices.value.incompatible ? t('extension.noCompatibleVersion') : ''
  })

  async function saveVersion(): Promise<void> {
    const choice = selection.value
    if (!choice || !versionModel.value || versionLoading.value || runtime.busyPeer) return
    const { peer } = choice
    const distribution = distributionModel.value
    const version = versionModel.value
    const sourceRepository = source.value
    const { meta, isCurrent } = captureExtensionHost()
    const ownsSelection = () => isCurrent() && selection.value === choice
    const commandError = await runtime.perform(peer, (target) =>
      selectExtensionPeerVersion(target, {
        name,
        nickname: data.extension.nickname ?? name,
        releases: getExtensionRegistry(),
        version,
        sourceRepository,
        distribution,
      })
    )
    if (!ownsSelection()) return
    if (commandError instanceof PeerOutcomeUnknown) {
      // perform() has already refreshed installations. A failed refresh can retain pre-write data.
      const snapshot = client.getQueryState(extensionsQuery.queryKey)
      const observed =
        snapshot?.status === 'success' && !snapshot.isInvalidated
          ? snapshot.data?.find((row) => row.extension.name === name)?.installations[peer.id]
          : await ExtensionParticipationModel.readForConnection(meta, peer.id, name).catch(
              () => null
            )
      if (
        !ownsSelection() ||
        observed?.distribution !== distribution ||
        observed.version !== version ||
        (observed.source_repository ?? undefined) !== sourceRepository
      )
        return
    } else if (commandError) return
    versionOpen.value = false
  }

  return {
    selectedPeer,
    versionOpen,
    versionLoading,
    versionModel,
    distributionModel,
    versionOptions: computed(() => choices.value.options),
    versionError,
    distributionOptions,
    openVersion,
    unavailable,
    missing,
    knownPublishedFormats,
    saveVersion,
  }
}
