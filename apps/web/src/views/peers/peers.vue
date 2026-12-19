<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { InkButton, InkSkeleton, InkPlaceholder } from '@inkcre/ui-web'
import { RouterLink } from 'vue-router'
import { currentWebPeer, hasConnectedConfig as connected } from '@/core'
import { useListRefresh } from '@/composables/use-list-refresh'
import {
  configStore,
  Peer,
  PeerManager,
  probePeerReadiness,
  type PeerReadinessObservation,
} from '@inkcre/core'
import PeerCard from '@/components/peer/peerCard/peerCard.vue'

const { t } = useI18n()
const peers = ref<Peer[]>([])
const livePeers = ref(new Set<string>())
const readiness = ref(new Map<string, PeerReadinessObservation>())
const currentPeerId = configStore.metaConfig.INKCRE_PEER_ID
const list = useListRefresh(async () => {
  const all = await Peer.list()
  peers.value = all
  const self = all.find((peer) => peer.id === currentPeerId)
  if (self && currentPeerId === configStore.metaConfig.INKCRE_PEER_ID)
    currentWebPeer.value = { id: self.id, name: self.name }
  readiness.value = new Map(
    await Promise.all(all.map(async (peer) => [peer.id, await probePeerReadiness(peer)] as const))
  )
  livePeers.value = new Set((await PeerManager.listLive()).map((peer) => peer.id))
})
if (connected.value) void list.refresh()

const getPeerStatus = (peer: Peer): 'online' | 'offline' | 'unknown' => {
  if (peer.id === currentPeerId || livePeers.value.has(peer.id)) return 'online'
  return peer.lease_expires_at === null ? 'unknown' : 'offline'
}
</script>

<template>
  <main class="peers-view" :aria-label="t('peer.title')">
    <h1 class="sr-only">{{ t('peer.title') }}</h1>
    <section class="peer-list">
      <div v-if="connected" class="peer-list__header">
        <InkButton
          :text="t('peer.refresh')"
          size="sm"
          :is-loading="list.loading"
          :disabled="list.loading"
          @click="list.refresh"
        />
      </div>

      <InkPlaceholder v-if="!connected" :title="t('extension.connectDeployment')">
        <template #actions
          ><RouterLink to="/settings">{{ t('common.settings') }}</RouterLink></template
        >
      </InkPlaceholder>
      <div
        v-else-if="list.loading && peers.length === 0"
        class="peer-list__list"
        role="status"
        :aria-label="t('common.loading')"
      >
        <div v-for="index in 3" :key="index" class="peer-list__skeleton" aria-hidden="true">
          <InkSkeleton style="width: 40%" /><InkSkeleton style="width: 70%" />
        </div>
      </div>
      <InkPlaceholder
        v-else-if="list.error && peers.length === 0"
        state="error"
        :title="t('peer.listFailed')"
        :description="t('peer.errorDescription')"
      >
        <template #actions>
          <InkButton :text="t('common.retry')" @click="list.refresh" />
          <details class="peer-list__error-details">
            <summary>{{ t('common.errorDetails') }}</summary>
            <code>{{ list.error }}</code>
          </details>
        </template>
      </InkPlaceholder>
      <InkPlaceholder v-else-if="peers.length === 0" :title="t('peer.empty')" />
      <div v-else class="peer-list__list">
        <PeerCard
          v-for="peer in peers"
          :key="peer.id"
          :peer="peer"
          :status="getPeerStatus(peer)"
          :current="peer.id === currentPeerId"
          :readiness="readiness.get(peer.id)"
          @updated="list.refreshAfterChange"
        />
      </div>
      <div v-if="list.error && peers.length" class="peer-list__error">
        <p role="alert">{{ t('peer.listFailed') }}</p>
        <details>
          <summary>{{ t('common.details') }}</summary>
          {{ list.error }}
        </details>
        <InkButton :text="t('common.retry')" size="sm" @click="list.refresh" />
      </div>
    </section>
  </main>
</template>

<style lang="scss" scoped src="./peers.scss" />
