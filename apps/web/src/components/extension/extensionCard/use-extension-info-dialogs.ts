import { computed, ref } from 'vue'
import { useAsyncState } from '@vueuse/core'
import { getExtensionRegistryOrigin } from '@/core'
import { parseConfig } from '@/components/schemaConfigEditor/parse-config'
import { useI18n } from 'vue-i18n'
import {
  ExtensionModel,
  type ExtensionParticipation,
  type Peer,
  getGitHubExtensionDocumentation,
  getGitHubExtensionRelease,
} from '@inkcre/core'
import {
  getExtensionDocumentation,
  type ExtensionDocumentationLink,
} from '@inkcre/extension-runtime-web'
import type { JsonEditorValidation } from '@inkcre/ui-web'
import type { ExtensionCardData, useExtensionPeerRuntime } from './use-extension-peer-runtime'

export function useExtensionInfoDialogs(options: {
  data: ExtensionCardData
  runtime: ReturnType<typeof useExtensionPeerRuntime>
  onUpdated: (extension: ExtensionCardData['extension']) => void
}) {
  const { t } = useI18n()
  const { data, runtime, onUpdated } = options

  const docsOpen = ref(false)
  const docsPeerName = ref('')
  const {
    state: documentation,
    isLoading: docsLoading,
    error: docsError,
    executeImmediate: loadDocumentation,
  } = useAsyncState(readDocumentation, [], { immediate: false, onError: () => undefined })

  function openDocumentation(peer: Peer, pin: ExtensionParticipation): void {
    docsPeerName.value = `${peer.name} · ${runtime.distributionLabel(pin.distribution)} ${pin.version}`
    docsOpen.value = true
    void loadDocumentation(pin)
  }

  async function readDocumentation({
    distribution,
    source_repository,
    version,
  }: ExtensionParticipation): Promise<ExtensionDocumentationLink[]> {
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

  const configOpen = ref(false)
  const configSaving = ref(false)
  const configModel = ref('')
  const schemaPeerId = ref('')
  const configValidation = ref<JsonEditorValidation>()
  const configError = ref('')

  const schemaOptions = computed(() =>
    data.participations
      .filter((row) => row.config_schema && row.distribution)
      .map((row) => ({
        label: `${data.peers.find((peer) => peer.id === row.peer_id)?.name ?? row.peer_id} · ${runtime.distributionLabel(row.distribution)} ${row.version}`,
        value: row.peer_id,
      }))
  )
  const configSchema = computed(
    () => runtime.pins.value.get(schemaPeerId.value)?.config_schema ?? undefined
  )
  const canSaveConfig = computed(
    () =>
      configValidation.value?.status === 'valid' &&
      configValidation.value.text === configModel.value
  )

  function openConfig(): void {
    configModel.value = JSON.stringify(data.extension.config, null, 2)
    schemaPeerId.value = schemaOptions.value.some((option) => option.value === data.currentPeerId)
      ? data.currentPeerId
      : ''
    configValidation.value = undefined
    configError.value = ''
    configOpen.value = true
  }

  async function saveConfig(): Promise<void> {
    if (configSaving.value || !canSaveConfig.value) return
    configSaving.value = true
    try {
      const config = parseConfig(configModel.value)
      if (!config) throw new Error(t('common.invalidConfig'))
      const shared = await ExtensionModel.get(data.extension.name)
      if (!shared) throw new Error('Extension no longer exists.')
      onUpdated(await shared.updateConfig(config))
      configOpen.value = false
    } catch (error) {
      configError.value = error instanceof Error ? error.message : String(error)
    } finally {
      configSaving.value = false
    }
  }

  return {
    documentation,
    docsOpen,
    docsLoading,
    docsError: computed(() =>
      docsError.value instanceof Error ? docsError.value.message : docsError.value
    ),
    docsPeerName,
    openDocumentation,
    configOpen,
    configSaving,
    configModel,
    schemaPeerId,
    configValidation,
    configError,
    schemaOptions,
    configSchema,
    canSaveConfig,
    openConfig,
    saveConfig,
  }
}
