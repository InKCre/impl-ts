<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { InkButton, InkSkeleton, InkPlaceholder } from '@inkcre/ui-web'
import { RouterLink } from 'vue-router'
import { hasConnectedConfig as connected } from '@/core'
import { usePeers } from '@/queries/peers'
import type { Peer } from '@inkcre/core'
import PeerCard from '@/components/peer/peerCard/peerCard.vue'

const { t } = useI18n()
const list = usePeers()

const getPeerStatus = (peer: Peer): 'online' | 'offline' | 'unknown' => {
  if (peer.id === list.currentPeerId || list.livePeerIds.has(peer.id)) return 'online'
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
        v-else-if="list.loading && list.peers.length === 0"
        class="peer-list__list"
        role="status"
        :aria-label="t('common.loading')"
      >
        <div v-for="index in 3" :key="index" class="peer-list__skeleton" aria-hidden="true">
          <InkSkeleton style="width: 40%" /><InkSkeleton style="width: 70%" />
        </div>
      </div>
      <InkPlaceholder
        v-else-if="list.error && list.peers.length === 0"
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
      <InkPlaceholder v-else-if="list.peers.length === 0" :title="t('peer.empty')" />
      <div v-else class="peer-list__list">
        <PeerCard
          v-for="peer in list.peers"
          :key="peer.id"
          :peer="peer"
          :status="getPeerStatus(peer)"
          :current="peer.id === list.currentPeerId"
          @updated="list.update"
          @refresh="list.refresh"
        />
      </div>
      <div v-if="list.error && list.peers.length" class="peer-list__error">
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
