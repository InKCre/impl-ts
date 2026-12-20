<script setup lang="ts">
import { ref } from 'vue'
import { useInspector } from '../use-inspector'
import { useI18n } from 'vue-i18n'
import dayjs from 'dayjs'
import { InkButton, InkSkeleton, InkPopup } from '@inkcre/ui-web'
import {
  Block,
  type BlockRef,
  getInfoBaseRouter,
  OrganizationManager,
  PeerOutcomeUnknown,
} from '@inkcre/core'

const props = defineProps<{ block: BlockRef }>()
const emit = defineEmits<{ ruminated: [] }>()
const { t } = useI18n()
const router = getInfoBaseRouter()

const open = ref(true)
const { state, retry } = useInspector(() => props.block, Block)
const rumination = ref<'idle' | 'pending' | 'success' | 'error' | 'outcome-unknown'>('idle')

function close(): void {
  void router.back()
}

function onOpenChange(value: boolean): void {
  open.value = value
  if (!value) close()
}

function viewSolvedContent(): void {
  void router.push({ name: 'solved-content', block: props.block })
}

async function ruminate(): Promise<void> {
  rumination.value = 'pending'
  try {
    await OrganizationManager.ruminate(props.block)
    rumination.value = 'success'
    emit('ruminated')
  } catch (cause) {
    rumination.value = cause instanceof PeerOutcomeUnknown ? 'outcome-unknown' : 'error'
  }
}
</script>

<template>
  <InkPopup
    class="info-base-side-panel"
    style="width: 420px; padding: 0"
    :open="open"
    :scrim="false"
    position="right"
    :aria-label="t('infoBase.blockInspector.title')"
    @update:open="onOpenChange"
  >
    <section class="block-inspector-popup">
      <header class="block-inspector-popup__header">
        <h3>{{ t('infoBase.blockInspector.title') }}</h3>
        <InkButton
          icon="i-mdi-close"
          :aria-label="t('common.close')"
          theme="subtle"
          type="square"
          @click="close"
        />
      </header>

      <div
        v-if="state.status === 'loading'"
        class="block-inspector-popup__skeleton"
        role="status"
        :aria-label="t('common.loading')"
      >
        <InkSkeleton
          v-for="index in 4"
          :key="index"
          :style="{ width: index % 2 ? '40%' : '75%' }"
        />
      </div>
      <div v-else-if="state.status === 'missing'" class="block-inspector-popup__state">
        {{ t('infoBase.blockInspector.missing', { block: props.block }) }}
      </div>
      <div v-else-if="state.status === 'error'" class="block-inspector-popup__state">
        <p role="alert">{{ t('infoBase.blockInspector.loadFailed') }}</p>
        <details>
          <summary>{{ t('common.errorDetails') }}</summary>
          {{ state.error.message }}
        </details>
        <InkButton :text="t('common.retry')" @click="retry++" />
      </div>

      <div v-else class="block-inspector-popup__body">
        <dl class="block-inspector-popup__facts">
          <dt>{{ t('infoBase.blockInspector.id') }}</dt>
          <dd>#{{ state.item.id }}</dd>
          <dt>{{ t('infoBase.blockInspector.resolver') }}</dt>
          <dd>
            <code>{{ state.item.resolver }}</code>
          </dd>
          <dt>{{ t('infoBase.blockInspector.created') }}</dt>
          <dd>{{ dayjs(state.item.created_at).format('YYYY-MM-DD HH:mm') }}</dd>
          <dt>{{ t('infoBase.blockInspector.updated') }}</dt>
          <dd>{{ dayjs(state.item.updated_at).format('YYYY-MM-DD HH:mm') }}</dd>
          <template v-if="state.item.storage !== null"
            ><dt>{{ t('infoBase.blockInspector.storage') }}</dt>
            <dd>#{{ state.item.storage }}</dd></template
          >
        </dl>

        <div class="block-inspector-popup__actions">
          <InkButton
            :text="t('infoBase.blockInspector.viewContent')"
            theme="primary"
            @click="viewSolvedContent"
          />
          <InkButton
            :text="t('infoBase.blockInspector.ruminate')"
            :is-loading="rumination === 'pending'"
            @click="ruminate"
          />
          <p
            v-if="rumination !== 'idle' && rumination !== 'pending'"
            :role="rumination === 'success' ? 'status' : 'alert'"
          >
            {{ t(`infoBase.blockInspector.rumination.${rumination}`) }}
          </p>
        </div>
      </div>
    </section>
  </InkPopup>
</template>

<style lang="scss" scoped src="./BlockInspectorPopup.scss" />

<style lang="scss" src="../inspector-panel.scss" />
