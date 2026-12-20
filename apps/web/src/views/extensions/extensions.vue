<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/vue-query'
import { errorMessage } from '@/utils/format'
import { z } from 'zod'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { InkButton, InkSkeleton, InkPlaceholder, InkDropdown } from '@inkcre/ui-web'
import { toast } from '@/components/toast/toast'
import { usePeers } from '@/queries/peers'
import { extensionsQuery, runtimeQuery } from '@/queries/extensions'
import { usePageObjectTitle } from '@/composables/use-page-object-title'
import { Peer, getGitHubExtensionRelease } from '@inkcre/core'
import { extensionTarget, selectExtensionPeerVersion } from '@/extension-peer-control'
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
const client = useQueryClient()
const peerList = usePeers()
const { currentPeerId } = peerList
const extensionList = reactive(useQuery({ ...extensionsQuery, enabled: connected }))
const extensions = computed(() => extensionList.data ?? [])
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
const currentPeerFallback = Peer.parse({
  id: currentPeerId,
  name: t('extension.currentBrowser'),
  application_version: WEB_PEER_IDENTITY.applicationVersion,
  created_at: new Date(),
  updated_at: new Date(),
})
const availablePeers = computed(() =>
  peerList.peers.some((peer) => peer.id === currentPeerId)
    ? peerList.peers
    : [currentPeerFallback, ...peerList.peers]
)

function target(peer: Peer) {
  return extensionTarget(peer, currentPeerId, peerList.livePeerIds, getExtensionHost())
}

const peerError = computed(() =>
  formatErrorMessage(peerList.error, 'extension.peerListUnavailable')
)
const extensionError = computed(
  () =>
    extensionList.error &&
    formatErrorMessage(errorMessage(extensionList.error), 'extension.errorDescription')
)

function refreshAll(): void {
  void extensionList.refetch()
  void peerList.refresh()
  void client.invalidateQueries({ queryKey: ['extension-runtime'] })
}

const { data: browseUrl, error: registryError } = useQuery({
  queryKey: ['registry', 'browse'],
  queryFn: async () => {
    const url = new URL(await getExtensionRegistryOrigin())
    url.searchParams.set('app_origin', window.location.origin)
    url.searchParams.set('client_origin', window.location.origin)
    return url.href
  },
})

const install = computed(
  () => route.query.install !== undefined || route.query.version !== undefined
)
async function loadRelease(link: z.infer<typeof InstallLink>) {
  const { install: name, version, distribution, source_repository: repository } = link
  const result =
    repository === undefined
      ? await getExtensionRegistry().getRelease(name, version, true, distribution)
      : await getGitHubExtensionRelease(repository, name, distribution, version)
  return {
    name: result.name,
    nickname: 'repository' in result ? result.name : result.nickname,
    sourceRepository: 'repository' in result ? result.repository : undefined,
    version: result.version,
    distribution: result.distribution,
    supportsWeb: isCompatibleWithCurrentWebSdk(result),
  }
}
const releaseQuery = reactive(
  useQuery(() => {
    const link = InstallLink.safeParse(route.query)
    return {
      queryKey: ['install-release', link.data],
      enabled: install.value,
      gcTime: 0,
      queryFn() {
        if (!link.success) throw new Error(t('extension.invalidInstallLink'))
        return loadRelease(link.data)
      },
    }
  })
)
const release = computed(() => releaseQuery.data)
usePageObjectTitle(
  computed(() => {
    const record = release.value
    return record ? `${record.nickname || record.name} v${record.version}` : undefined
  })
)

const existing = computed(() =>
  extensions.value.find(({ extension }) => extension.name === release.value?.name)
)
type Candidate = { peer: Peer; record: Awaited<ReturnType<typeof loadRelease>> }
const candidates = computed<Candidate[]>(() => {
  const record = release.value
  if (!record || peerList.loading || !connected.value) return []
  return availablePeers.value
    .filter((peer) => peer.id !== currentPeerId || record.supportsWeb)
    .map((peer) => ({ peer, record }))
})
const observations = useQueries({
  queries: computed(() =>
    candidates.value.map(({ peer, record }) => runtimeQuery(record.name, target(peer), 'install'))
  ),
})
const installPeers = computed(() =>
  candidates.value.filter(({ record }, index) =>
    observations.value[index]?.data?.supported_distributions.includes(record.distribution)
  )
)
const installPeerId = ref(currentPeerId)
const selected = computed(
  () =>
    installPeers.value.find(({ peer }) => peer.id === installPeerId.value) ?? installPeers.value[0]
)
const selection = reactive(
  useMutation({
    mutationFn: ({ peer, record }: Candidate) => {
      const pin = existing.value?.installations[peer.id]
      return selectExtensionPeerVersion(target(peer), {
        name: record.name,
        nickname: record.nickname,
        releases: getExtensionRegistry(),
        version: record.version,
        distribution: record.distribution,
        sourceRepository: record.sourceRepository ?? (pin?.source_repository ? null : undefined),
      })
    },
    onSettled: () => client.invalidateQueries(extensionsQuery),
  })
)

watch(
  () => route.query,
  () => {
    selection.reset()
    installPeerId.value = currentPeerId
  }
)

function installRelease(): void {
  if (!selected.value || selection.isPending) return
  selection.mutate(selected.value, {
    onSuccess() {
      toast.success(t('extension.installSuccess'))
      showRepositories.value = false
      void router.replace('/extensions')
    },
  })
}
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
        :is-loading="extensionList.isFetching || peerList.loading"
        :disabled="extensionList.isFetching || peerList.loading"
        @click="refreshAll"
      />
    </div>
    <p v-if="registryError" role="alert" class="extensions-view__error">
      {{ t('extension.registryUnavailable') }}:
      {{ formatErrorMessage(errorMessage(registryError), 'extension.registryUnavailable') }}
    </p>

    <section v-if="showRepositories && !install" class="extensions-view__install">
      <RepositoryBrowser />
    </section>

    <section v-if="install" class="extensions-view__install">
      <div
        v-if="
          releaseQuery.isLoading ||
          (release && (peerList.loading || observations.some((query) => query.isFetching)))
        "
        class="extensions-view__skeleton"
        role="status"
        :aria-label="t('common.loading')"
      >
        <InkSkeleton style="width: 55%; height: 1.5rem" /><InkSkeleton
          style="width: 75%"
        /><InkSkeleton style="width: 30%" />
      </div>
      <InkPlaceholder
        v-else-if="releaseQuery.error"
        state="error"
        :title="t('extension.releaseUnavailable')"
        :description="errorMessage(releaseQuery.error)"
      >
        <template #actions>
          <InkButton :text="t('common.retry')" @click="releaseQuery.refetch()" />
        </template>
      </InkPlaceholder>
      <template v-else-if="release">
        <h2>{{ release.nickname }}</h2>
        <p class="extensions-view__install-coordinate">
          {{ release.name }} · v{{ release.version }}
        </p>
        <p class="extensions-view__install-hosts">
          {{ release.distribution === 'python' ? t('extension.hostCore') : t('extension.hostWeb') }}
        </p>
        <a
          v-if="release.sourceRepository"
          :href="release.sourceRepository"
          target="_blank"
          rel="noopener noreferrer"
        >
          {{ release.sourceRepository.replace('https://github.com/', '') }} ↗
        </a>
        <InkDropdown
          v-if="connected"
          :model-value="selected?.peer.id"
          @update:model-value="installPeerId = String($event)"
          :label="t('extension.targetPeer')"
          :options="installPeers.map(({ peer }) => ({ label: peer.name, value: peer.id }))"
        />
        <p v-if="connected && !installPeers.length" class="extensions-view__notice">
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
        <p v-if="selection.error" role="alert" class="extensions-view__error">
          {{ errorMessage(selection.error) }}
        </p>
        <div class="extensions-view__install-actions">
          <InkButton
            theme="primary"
            :text="t('extension.install')"
            :disabled="!connected || extensionList.isFetching || !!extensionError || !selected"
            :is-loading="selection.isPending"
            @click="installRelease"
          />
          <span v-if="selection.isPending" aria-disabled="true">{{ t('common.cancel') }}</span>
          <RouterLink v-else to="/extensions">{{
            existing ? t('extension.manage') : t('common.cancel')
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
          v-if="extensionList.isFetching && !extensions.length"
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
            <InkButton :text="t('common.retry')" @click="extensionList.refetch()" />
            <details class="extensions-view__error-details">
              <summary>{{ t('common.errorDetails') }}</summary>
              <code>{{ extensionError }}</code>
            </details>
          </template>
        </InkPlaceholder>
        <InkPlaceholder
          v-else-if="extensions.length === 0 && !extensionList.isFetching"
          :title="t('extension.noneInstalled')"
          :description="t('extension.noneInstalledDescription')"
        />
        <extensionCard
          v-for="{ extension, installations } in extensions"
          :key="extension.name"
          :extension="extension"
          :installations="installations"
          :peers="availablePeers"
          :live-peer-ids="peerList.livePeerIds"
          :current-peer-id="currentPeerId"
          :peer-selection-disabled="peerList.loading || !!peerError"
        />
        <div v-if="extensionError && extensions.length" class="extensions-view__error">
          <p role="alert">{{ t('extension.installedUnavailable') }}</p>
          <details>
            <summary>{{ t('common.errorDetails') }}</summary>
            {{ extensionError }}
          </details>
          <InkButton :text="t('common.retry')" size="sm" @click="extensionList.refetch()" />
        </div>
      </section>
    </template>
  </main>
</template>

<style lang="scss" scoped src="./extensions.scss" />
