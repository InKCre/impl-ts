<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { errorMessage } from '@/utils/format'
import { z } from 'zod'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { InkButton, InkSkeleton, InkPlaceholder, InkDropdown } from '@inkcre/ui-web'
import { toast } from '@/components/toast/toast'
import { useListRefresh } from '@/composables/use-list-refresh'
import { usePageObjectTitle } from '@/composables/use-page-object-title'
import {
  configStore,
  Peer,
  PeerManager,
  ExtensionParticipationModel,
  getGitHubExtensionRelease,
  type ExtensionParticipation,
  type InstalledExtension,
} from '@inkcre/core'
import type { ReleaseRecord } from '@inkcre/extension-runtime-web'
import {
  extensionTarget,
  observeExtensionPeer,
  selectExtensionPeerVersion,
} from '@/extension-peer-control'
import extensionCard from '@/components/extension/extensionCard/extensionCard.vue'
import RepositoryBrowser from './repositoryBrowser.vue'
import {
  getExtensionHost,
  getExtensionRegistry,
  getExtensionRegistryOrigin,
  isCompatibleWithCurrentWebSdk,
  WEB_PEER_IDENTITY,
  hasConnectedConfig as connected,
} from '@/core'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const currentPeerId = configStore.metaConfig.INKCRE_PEER_ID
const peers = ref<Peer[]>([])
const livePeerIds = ref<ReadonlySet<string>>(new Set())
const extensions = ref<InstalledExtension[]>([])
const participations = ref<ExtensionParticipation[]>([])
const installPeerId = ref(currentPeerId)
const browseUrl = ref<string | null>(null)
const showRepositories = ref(false)

function formatErrorMessage(message: string, fallbackKey: string): string {
  if (message.includes('<!doctype') || message.includes('<html') || message.length > 200) {
    return t(fallbackKey)
  }

  if (message.includes('prepared statement')) {
    return t('common.databaseError')
  }

  if (message.includes('Failed to fetch') || message.includes('NetworkError')) {
    return t('common.networkError')
  }

  return message
}
const InstallLink = z.object({
  install: z.string(),
  version: z.string(),
  distribution: z.enum(['python', 'module_federation']),
  source_repository: z.string().optional(),
})
type InstallRelease = Pick<ReleaseRecord, 'name' | 'nickname' | 'version' | 'distribution'> & {
  sourceRepository?: string
}
type Installation =
  | { phase: 'loading'; release?: InstallRelease }
  | { phase: 'failed'; message: string }
  | { phase: 'ready' | 'installing'; release: InstallRelease; peers: Peer[]; error?: string }

const install = shallowRef<Installation>()
const installed = (name: string) => extensions.value.some((row) => row.name === name)
const selectedPeer = computed(() => {
  const state = install.value
  if (!state || !('peers' in state)) return undefined
  return state.peers.find((peer) => peer.id === installPeerId.value)
})
usePageObjectTitle(
  computed(() => {
    const release = install.value?.phase !== 'failed' && install.value?.release
    return release ? `${release.nickname || release.name} v${release.version}` : undefined
  })
)
let releaseRequest = 0
onScopeDispose(() => {
  releaseRequest++
  install.value = undefined
})
const currentPeerFallback = Peer.parse({
  id: currentPeerId,
  name: t('extension.currentBrowser'),
  application_version: WEB_PEER_IDENTITY.applicationVersion,
  created_at: new Date(),
  updated_at: new Date(),
})
const availablePeers = computed(() =>
  peers.value.some((peer) => peer.id === currentPeerId)
    ? peers.value
    : [currentPeerFallback, ...peers.value]
)

function target(peer: Peer) {
  return extensionTarget(peer, currentPeerId, livePeerIds.value, getExtensionHost())
}

const peerList = useListRefresh(async () => {
  const [all, live] = await Promise.all([Peer.list(), PeerManager.listLive()])
  peers.value = all
  livePeerIds.value = new Set(live.map((peer) => peer.id))
})
const peerError = computed(() =>
  formatErrorMessage(peerList.error, 'extension.peerListUnavailable')
)

const extensionList = useListRefresh(async () => {
  for (let attempt = 1; ; attempt++) {
    try {
      const [shared, selections] = await Promise.all([
        getExtensionHost().list(),
        ExtensionParticipationModel.list(),
      ])
      extensions.value = shared
      participations.value = selections
      return
    } catch (error) {
      if (attempt >= 3 || !String(error).includes('prepared statement')) throw error
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt))
    }
  }
})
const extensionError = computed(() =>
  formatErrorMessage(extensionList.error, 'extension.errorDescription')
)

function refreshAll(): void {
  void extensionList.refresh()
  void peerList.refresh()
}

const registry = useListRefresh(async () => {
  const url = new URL(await getExtensionRegistryOrigin())
  url.searchParams.set('app_origin', window.location.origin)
  url.searchParams.set('client_origin', window.location.origin)
  browseUrl.value = url.href
})
void registry.refresh()

async function loadInstallRelease(): Promise<void> {
  const request = ++releaseRequest
  if (route.query.install === undefined && route.query.version === undefined) {
    install.value = undefined
    return
  }
  const link = InstallLink.safeParse(route.query)
  if (!link.success) {
    install.value = { phase: 'failed', message: t('extension.invalidInstallLink') }
    return
  }
  const { install: name, version, distribution, source_repository: repository } = link.data
  install.value = { phase: 'loading' }
  const peersReady = peerList.refresh()
  try {
    const result =
      repository === undefined
        ? await getExtensionRegistry().getRelease(name, version, true, distribution)
        : await getGitHubExtensionRelease(repository, name, distribution, version)
    if (request !== releaseRequest) return
    const release =
      'repository' in result
        ? { ...result, nickname: result.name, sourceRepository: result.repository }
        : result
    install.value = { phase: 'loading', release }
    await peersReady
    if (request !== releaseRequest) return
    const supportsWeb = isCompatibleWithCurrentWebSdk(result)
    const options = await Promise.all(
      availablePeers.value.map(async (peer) => {
        if (peer.id === currentPeerId && !supportsWeb) return null
        try {
          const status = await observeExtensionPeer(target(peer), name)
          return status.supported_distributions.includes(distribution) ? peer : null
        } catch {
          return null
        }
      })
    )
    if (request !== releaseRequest) return
    const peers = options.filter((peer) => peer !== null)
    install.value = { phase: 'ready', release, peers }
    if (!selectedPeer.value) installPeerId.value = peers[0]?.id ?? currentPeerId
  } catch (error) {
    if (request === releaseRequest)
      install.value = {
        phase: 'failed',
        message: errorMessage(error),
      }
  }
}

async function installReleaseInDeployment(): Promise<void> {
  const offer = install.value
  const peer = selectedPeer.value
  if (offer?.phase !== 'ready' || !peer || !connected.value) return
  const { release } = offer
  const pending: Installation = { ...offer, phase: 'installing', error: undefined }
  install.value = pending
  try {
    const pin = participations.value.find(
      (row) => row.name === release.name && row.peer_id === peer.id
    )
    await selectExtensionPeerVersion(target(peer), {
      name: release.name,
      nickname: release.nickname,
      releases: getExtensionRegistry(),
      version: release.version,
      distribution: release.distribution,
      sourceRepository: release.sourceRepository ?? (pin?.source_repository ? null : undefined),
    })
    await extensionList.refreshAfterChange()
    if (install.value !== pending) return
    toast.success(t('extension.installSuccess'))
    showRepositories.value = false
    await router.replace('/extensions')
  } catch (error) {
    if (install.value === pending) install.value = { ...offer, error: errorMessage(error) }
  }
}

function updateExtension(updated: InstalledExtension): void {
  if (extensionList.loading) void extensionList.refreshAfterChange()
  const existing = extensions.value.find(({ name }) => name === updated.name)
  extensions.value = existing
    ? extensions.value.map((extension) => (extension.name === updated.name ? updated : extension))
    : [...extensions.value, updated].sort((left, right) => left.name.localeCompare(right.name))
}

watch(() => route.query, loadInstallRelease, { immediate: true })
watch(
  connected,
  (ready) => {
    if (ready) refreshAll()
  },
  { immediate: true }
)
</script>

<template>
  <main class="extensions-view" :aria-label="t('extension.title')">
    <h1 class="sr-only">{{ t('extension.title') }}</h1>
    <div class="extensions-view__actions">
      <InkButton
        v-if="!install"
        :text="t('extension.browseRepositories')"
        :aria-expanded="showRepositories"
        size="sm"
        @click="showRepositories = !showRepositories"
      />
      <a v-if="browseUrl" :href="browseUrl" class="extensions-view__browse-link">
        {{ t('extension.browseRegistry') }} ↗
      </a>
      <InkButton
        v-if="connected && !install"
        :text="t('common.refresh')"
        size="sm"
        :is-loading="extensionList.loading || peerList.loading"
        :disabled="extensionList.loading || peerList.loading"
        @click="refreshAll"
      />
    </div>
    <p v-if="registry.error" role="alert" class="extensions-view__error">
      {{ t('extension.registryUnavailable') }}:
      {{ formatErrorMessage(registry.error, 'extension.registryUnavailable') }}
    </p>

    <section v-if="showRepositories && !install" class="extensions-view__install">
      <RepositoryBrowser />
    </section>

    <section v-if="install" class="extensions-view__install">
      <div
        v-if="install.phase === 'loading'"
        class="extensions-view__skeleton"
        role="status"
        :aria-label="t('common.loading')"
      >
        <InkSkeleton style="width: 55%; height: 1.5rem" /><InkSkeleton
          style="width: 75%"
        /><InkSkeleton style="width: 30%" />
      </div>
      <InkPlaceholder
        v-else-if="install.phase === 'failed'"
        state="error"
        :title="t('extension.releaseUnavailable')"
        :description="install.message"
      >
        <template #actions>
          <InkButton :text="t('common.retry')" @click="loadInstallRelease" />
        </template>
      </InkPlaceholder>
      <template v-else>
        <h2>{{ install.release.nickname }}</h2>
        <p class="extensions-view__install-coordinate">
          {{ install.release.name }} · v{{ install.release.version }}
        </p>
        <p class="extensions-view__install-hosts">
          {{
            install.release.distribution === 'python'
              ? t('extension.hostCore')
              : t('extension.hostWeb')
          }}
        </p>
        <a
          v-if="install.release.sourceRepository"
          :href="install.release.sourceRepository"
          target="_blank"
          rel="noopener noreferrer"
        >
          {{ install.release.sourceRepository.replace('https://github.com/', '') }} ↗
        </a>
        <InkDropdown
          v-if="connected"
          v-model="installPeerId"
          :label="t('extension.targetPeer')"
          :options="install.peers.map((peer) => ({ label: peer.name, value: peer.id }))"
        />
        <p v-if="connected && !install.peers.length" class="extensions-view__notice">
          {{ t('extension.noSupportedPeer') }}
        </p>
        <p v-if="!connected" class="extensions-view__notice">
          {{ t('extension.connectBeforeInstall') }}
          <RouterLink to="/settings">{{ t('common.settings') }}</RouterLink>
        </p>
        <p v-else-if="extensionError" role="alert" class="extensions-view__error">
          {{ t('extension.installedUnavailable') }}: {{ extensionError }}
        </p>
        <p v-else class="extensions-view__notice">{{ t('extension.installScope') }}</p>
        <p v-if="install.error" role="alert" class="extensions-view__error">{{ install.error }}</p>
        <div class="extensions-view__install-actions">
          <InkButton
            theme="primary"
            :text="t('extension.install')"
            :disabled="!connected || extensionList.loading || !!extensionError || !selectedPeer"
            :is-loading="install.phase === 'installing'"
            @click="installReleaseInDeployment"
          />
          <span v-if="install.phase === 'installing'" aria-disabled="true">{{
            t('common.cancel')
          }}</span>
          <RouterLink v-else to="/extensions">{{
            installed(install.release.name) ? t('extension.manage') : t('common.cancel')
          }}</RouterLink>
        </div>
      </template>
    </section>

    <InkPlaceholder
      v-else-if="!connected"
      :title="t('extension.connectDeployment')"
      :description="t('extension.connectDeploymentDescription')"
    >
      <template #actions>
        <RouterLink to="/settings">{{ t('common.settings') }}</RouterLink>
      </template>
    </InkPlaceholder>

    <template v-else>
      <section v-if="peerError" class="extensions-view__peer-status">
        <p role="alert" class="extensions-view__error">
          {{ t('extension.peerListUnavailable', { error: peerError }) }}
        </p>
        <InkButton :text="t('common.retry')" size="sm" @click="peerList.refresh" />
      </section>

      <section class="extensions-view__list">
        <div
          v-if="extensionList.loading && !extensions.length"
          role="status"
          :aria-label="t('common.loading')"
        >
          <div v-for="index in 3" :key="index" class="extensions-view__skeleton" aria-hidden="true">
            <InkSkeleton style="width: 40%" /><InkSkeleton style="width: 65%" />
          </div>
        </div>
        <InkPlaceholder
          v-else-if="extensionError && !extensions.length"
          state="error"
          :title="t('extension.installedUnavailable')"
          :description="t('extension.errorDescription')"
        >
          <template #actions>
            <InkButton :text="t('common.retry')" @click="extensionList.refresh" />
            <details class="extensions-view__error-details">
              <summary>{{ t('common.errorDetails') }}</summary>
              <code>{{ extensionError }}</code>
            </details>
          </template>
        </InkPlaceholder>
        <InkPlaceholder
          v-else-if="extensions.length === 0 && !extensionList.loading"
          :title="t('extension.noneInstalled')"
          :description="t('extension.noneInstalledDescription')"
        />
        <extensionCard
          v-for="extension in extensions"
          :key="extension.name"
          :extension="extension"
          :participations="participations.filter((row) => row.name === extension.name)"
          :peers="availablePeers"
          :live-peer-ids="livePeerIds"
          :current-peer-id="currentPeerId"
          :peer-selection-disabled="peerList.loading || !!peerError"
          @updated="updateExtension"
          @participation-changed="extensionList.refreshAfterChange"
        />
        <div v-if="extensionError && extensions.length" class="extensions-view__error">
          <p role="alert">{{ t('extension.installedUnavailable') }}</p>
          <details>
            <summary>{{ t('common.errorDetails') }}</summary>
            {{ extensionError }}
          </details>
          <InkButton :text="t('common.retry')" size="sm" @click="extensionList.refresh" />
        </div>
      </section>
    </template>
  </main>
</template>

<style lang="scss" scoped src="./extensions.scss" />
