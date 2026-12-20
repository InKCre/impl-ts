import { computed, ref } from 'vue'
import { skipToken, useQuery, useQueryClient } from '@tanstack/vue-query'
import { extensionsQuery } from '@/queries/extensions'
import { captureExtensionHost, getExtensionRegistryOrigin } from '@/core'
import { useI18n } from 'vue-i18n'
import {
  type ExtensionInstallation,
  type Peer,
  getGitHubExtensionDocumentation,
  getGitHubExtensionRelease,
} from '@inkcre/core'
import {
  getExtensionDocumentation,
  type ExtensionDocumentationLink,
} from '@inkcre/extension-runtime-web'
import type { ExtensionCardData, useExtensionPeerRuntime } from './use-extension-peer-runtime'

export function useExtensionInfoDialogs(options: {
  data: ExtensionCardData
  runtime: ReturnType<typeof useExtensionPeerRuntime>
}) {
  const { t } = useI18n()
  const { data, runtime } = options
  const client = useQueryClient()

  const docsOpen = ref(false)
  const docsPeerName = ref('')
  const selected = ref<ExtensionInstallation>()
  const {
    data: documentation,
    isFetching: docsLoading,
    error: docsError,
  } = useQuery(() => {
    const pin = selected.value
    return {
      queryKey: [
        'extension-docs',
        data.extension.name,
        pin?.version,
        pin?.distribution,
        pin?.source_repository,
      ],
      queryFn: pin && docsOpen.value ? () => readDocumentation(pin) : skipToken,
    }
  })

  function openDocumentation(peer: Peer, pin: ExtensionInstallation): void {
    docsPeerName.value = `${peer.name} · ${runtime.distributionLabel(pin.distribution)} ${pin.version}`
    docsOpen.value = true
    selected.value = pin
  }

  async function readDocumentation({
    distribution,
    source_repository,
    version,
  }: ExtensionInstallation): Promise<ExtensionDocumentationLink[]> {
    if (distribution !== 'python' && distribution !== 'module_federation')
      throw new Error(t('extension.managedByPeer'))
    const name = data.extension.name
    if (!source_repository) {
      return (
        (await getExtensionDocumentation(
          await getExtensionRegistryOrigin(),
          name,
          version,
          distribution
        )) ?? []
      )
    }
    const release = await getGitHubExtensionRelease(source_repository, name, distribution, version)
    const url = await getGitHubExtensionDocumentation(release)
    if (!url) return []
    return [{ entry_url: url, scope: distribution === 'python' ? 'python' : 'module-federation' }]
  }

  const schemaPeerId = ref('')
  const schemaOptions = computed(() =>
    Object.entries(data.installations)
      .filter(([, row]) => row.config_schema && row.distribution)
      .map(([id, row]) => ({
        label: `${data.peers.find((peer) => peer.id === id)?.name ?? id} · ${runtime.distributionLabel(row.distribution)} ${row.version}`,
        value: id,
      }))
  )
  const configSchema = computed(
    () => data.installations[schemaPeerId.value]?.config_schema ?? undefined
  )
  function selectDefaultSchema() {
    schemaPeerId.value = schemaOptions.value.some((option) => option.value === data.currentPeerId)
      ? data.currentPeerId
      : ''
  }

  async function saveConfig(config: Record<string, unknown>) {
    const { isCurrent } = captureExtensionHost()
    const extension = await data.extension.updateConfig(config)
    if (!isCurrent()) return
    if (client.isFetching(extensionsQuery)) void client.invalidateQueries(extensionsQuery)
    client.setQueryData(extensionsQuery.queryKey, (rows) =>
      rows?.map((row) => (row.extension.name === extension.name ? { ...row, extension } : row))
    )
  }

  return {
    documentation: computed(() => documentation.value ?? []),
    docsOpen,
    docsLoading,
    docsError: computed(() => docsError.value?.message),
    docsPeerName,
    openDocumentation,
    schemaPeerId,
    schemaOptions,
    configSchema,
    selectDefaultSchema,
    saveConfig,
  }
}
