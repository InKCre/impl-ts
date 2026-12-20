<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import { useMutation, useQuery } from '@tanstack/vue-query'
import { useI18n } from 'vue-i18n'
import { InkButton, InkDialog, InkInput } from '@inkcre/ui-web'
import { toast } from '@/components/toast/toast'
import ConfigDialog from '@/components/schemaConfigEditor/configDialog.vue'
import { configStore, type Peer, PeerConfigSchema, probePeerReadiness } from '@inkcre/core'

const props = defineProps<{
  peer: Peer
  current: boolean
  status: 'online' | 'offline' | 'unknown'
}>()
const emit = defineEmits<{
  updated: [id: string, fields: Pick<Peer, 'name'> | Pick<Peer, 'config'>]
  refresh: []
}>()
const { t } = useI18n()

const configDialog = useTemplateRef('configDialog')
const deleteOpen = ref(false)
const capabilitiesOpen = ref(false)
const showRawCapabilities = ref(false)

const { data: readiness } = useQuery(() => ({
  queryKey: ['peers', 'readiness', props.peer.id, props.peer.config.http_public_base_url],
  queryFn: () => probePeerReadiness(props.peer),
}))

const hasIssues = computed(() => {
  const result = readiness.value
  if (!result || result.status === 'unavailable') return false
  return Object.values(result.diagnostics.database).some(
    (c) => typeof c === 'object' && (c.status === 'error' || c.problems?.length)
  )
})

const { mutate: savePeer, error: saveError } = useMutation({
  mutationFn: (name: string) => props.peer.saveName(name),
  onSuccess(_, name) {
    emit('updated', props.peer.id, { name })
    toast.success(t('peer.saveSuccess'))
  },
  onError: () => toast.error(t('common.saveFailed')),
})

async function saveConfig(config: Record<string, unknown>) {
  const localConfig = props.current && PeerConfigSchema.parse(config)
  await props.peer.saveConfig(config)
  if (localConfig) configStore.peerConfig = localConfig
  emit('updated', props.peer.id, { config })
}

const {
  mutate: remove,
  isPending: deleting,
  error: deleteError,
  reset,
} = useMutation({
  async mutationFn() {
    const removed = await props.peer.deleteIfOffline()
    emit('refresh')
    if (!removed) throw new Error(t('peer.deleteOnline'))
  },
  onSuccess() {
    deleteOpen.value = false
    toast.success(t('peer.deleteSuccess'))
  },
})

function openDelete() {
  reset()
  deleteOpen.value = true
}

const statusKeys = {
  online: 'peer.statusOnline',
  offline: 'peer.statusOffline',
  unknown: 'peer.statusUnknown',
} as const

const formatCapability = (cap: unknown): string => {
  if (typeof cap === 'string') return cap
  if (cap && typeof cap === 'object' && 'id' in cap) {
    return String(cap.id)
  }
  return JSON.stringify(cap)
}
</script>

<template>
  <article class="entity-card peer-card">
    <header class="entity-card__header">
      <div class="entity-card__title-group">
        <h3 class="entity-card__title peer-card__title">
          <InkInput :model-value="peer.name" type="inline" @confirm="savePeer($event)" />
        </h3>
        <span :class="['peer-card__status-badge', `peer-card__status--${status}`]">
          {{ t(statusKeys[status]) }}
        </span>
        <span v-if="current" class="peer-card__status-badge peer-card__status--current">
          {{ t('peer.current') }}
        </span>
        <button
          v-if="peer.capabilities.length > 0"
          type="button"
          class="peer-card__status-badge peer-card__status--capabilities peer-card__capabilities-btn"
          @click="capabilitiesOpen = true"
        >
          {{ t('peer.capabilitiesCount', { count: peer.capabilities.length }) }}
        </button>
      </div>
      <div class="entity-card__actions peer-card__actions">
        <InkButton :text="t('peer.editConfig')" size="sm" @click="configDialog?.open()" />
        <InkButton
          v-if="!current"
          :text="t('peer.delete')"
          size="sm"
          theme="danger"
          :disabled="status === 'online'"
          @click="openDelete"
        />
      </div>
    </header>

    <div class="entity-card__meta">
      <span>{{
        peer.application_version ? `v${peer.application_version}` : t('peer.versionUnknown')
      }}</span>
    </div>

    <p v-if="saveError" role="alert" class="peer-card__save-error text-feedback-error">
      {{ saveError.message || t('common.saveFailed') }}
    </p>

    <div v-if="hasIssues" class="peer-card__readiness-warning" role="alert">
      <p>{{ t('peer.readinessIssues') }}</p>
    </div>
    <div v-else-if="readiness?.status === 'unavailable'" class="peer-card__readiness-unavailable">
      <p>{{ t(`peer.readinessUnavailable.${readiness.reason}`) }}</p>
    </div>

    <ConfigDialog
      ref="configDialog"
      :title="t('peer.editConfig')"
      :config="peer.config"
      :schema="peer.config_schema"
      :save="saveConfig"
    />

    <InkDialog
      v-model="capabilitiesOpen"
      :title="t('peer.capabilitiesList')"
      :show-confirm="false"
      :cancel-text="t('common.close')"
    >
      <div class="peer-card__capabilities-header">
        <button
          type="button"
          class="peer-card__view-toggle"
          @click="showRawCapabilities = !showRawCapabilities"
        >
          {{ showRawCapabilities ? t('peer.viewFormatted') : t('peer.viewRaw') }}
        </button>
      </div>

      <ul v-if="!showRawCapabilities" class="peer-card__capabilities-list">
        <li v-for="(cap, index) in peer.capabilities" :key="index">
          <code>{{ formatCapability(cap) }}</code>
        </li>
      </ul>

      <pre v-else class="peer-card__capabilities-raw">{{
        JSON.stringify(peer.capabilities, null, 2)
      }}</pre>
    </InkDialog>

    <InkDialog
      v-model="deleteOpen"
      :title="t('peer.delete')"
      :confirm-text="t('peer.delete')"
      :cancel-text="t('common.cancel')"
      :is-loading="deleting"
      @confirm="!deleting && !current && remove()"
    >
      <div class="peer-card__delete-info">
        <p class="peer-card__delete-name">{{ peer.name }}</p>
        <code class="peer-card__delete-id">{{ peer.id }}</code>
      </div>
      <p>{{ t('peer.deleteConfirm') }}</p>
      <p v-if="status === 'online' && !deleteError" class="peer-card__delete-warning">
        {{ t('peer.deleteOnline') }}
      </p>
      <p v-if="deleteError" role="alert" class="text-feedback-error">
        {{ deleteError.message || t('peer.deleteFailed') }}
      </p>
    </InkDialog>
  </article>
</template>

<style lang="scss" scoped src="./peerCard.scss" />
