<script setup lang="ts">
import { onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { InkButton, InkLoading, InkPopup } from '@inkcre/ui-web'
import {
  Block,
  type BlockRef,
  CORE_RESOLVER_IDS,
  getInfoBaseRouter,
  Relation,
  Resolver,
  UnknownResolverError,
} from '@inkcre/core'

import { extensionHostRestoreState } from '@/core'
import SolvedContentRenderer from '@/components/info-base/SolvedContentRenderer/SolvedContentRenderer.vue'
import type { Inspection } from '../use-inspector'
import type { SolvedContentPopupProps } from './SolvedContentPopup'

const props = defineProps<SolvedContentPopupProps>()
const { t } = useI18n()
const router = getInfoBaseRouter()

const open = ref(true)
type Reading = Inspection<{ resolver: Resolver; content: unknown }>
const state = shallowRef<Reading>({ status: 'loading' })
const relatedContent = shallowRef<Relation[]>([])
const relatedContentFailed = ref(false)
let generation = 0
let lookupBeforeRestore = false

async function loadRelatedContent(block: BlockRef, current: number): Promise<void> {
  try {
    const relations = await Relation.getEndpointPage({
      blockIds: [block],
      endpoint: 'from_',
      contents: ['origin', 'annotation'],
      limit: 20,
    })
    if (current === generation) relatedContent.value = relations
  } catch {
    if (current === generation) relatedContentFailed.value = true
  }
}

async function load(refresh = false): Promise<void> {
  const current = ++generation
  const previous = state.value
  state.value = { status: 'loading' }
  relatedContent.value = []
  relatedContentFailed.value = false
  lookupBeforeRestore = false
  if (previous.status === 'success') await previous.item.resolver.dispose()

  let next: Resolver | null = null
  try {
    const block = await Block.find(props.block)
    if (current !== generation) return
    if (!block) {
      state.value = { status: 'missing' }
      return
    }
    lookupBeforeRestore = ['idle', 'restoring'].includes(extensionHostRestoreState.value)
    const resolverClass = Resolver.getClass(block.resolver)
    next = new resolverClass(block)
    const solved = await next.getSolvedContent({ refresh, materializeMissing: false })
    if (current !== generation) {
      await next.dispose()
      return
    }
    state.value = { status: 'success', item: { resolver: next, content: solved } }
    if (CORE_RESOLVER_IDS.some((id) => id === block.resolver)) {
      void loadRelatedContent(block.id, current)
    }
  } catch (cause) {
    await next?.dispose()
    if (current !== generation) return
    state.value = {
      status: 'error',
      error: cause instanceof Error ? cause : new Error(String(cause)),
    }
  }
}

watch(
  () => props.block,
  () => void load(),
  { immediate: true }
)
watch([extensionHostRestoreState, state], ([restore, reading]) => {
  if (
    ['restored', 'failed'].includes(restore) &&
    lookupBeforeRestore &&
    reading.status === 'error' &&
    reading.error instanceof UnknownResolverError
  ) {
    void load()
  }
})
onUnmounted(() => {
  generation += 1
  if (state.value.status === 'success') void state.value.item.resolver.dispose()
})

function close(): void {
  void router.back()
}

function onOpenChange(value: boolean): void {
  open.value = value
  if (!value) close()
}
</script>

<template>
  <InkPopup
    class="info-base-inspector-surface"
    style="width: 900px; max-width: 95vw; padding: 0"
    :open="open"
    :scrim="true"
    position="center"
    :aria-label="t('infoBase.solvedContent.title')"
    @update:open="onOpenChange"
  >
    <section class="solved-content-popup">
      <header class="solved-content-popup__header">
        <h3>{{ t('infoBase.solvedContent.title') }}</h3>
        <div class="solved-content-popup__controls">
          <InkButton
            icon="i-mdi-refresh"
            :aria-label="t('common.refresh')"
            theme="subtle"
            type="square"
            :disabled="state.status === 'loading'"
            @click="load(true)"
          />
          <InkButton
            icon="i-mdi-close"
            :aria-label="t('common.close')"
            theme="subtle"
            type="square"
            @click="close"
          />
        </div>
      </header>

      <div v-if="state.status === 'loading'" class="solved-content-popup__state">
        <InkLoading />
      </div>
      <div v-else-if="state.status === 'missing'" class="solved-content-popup__state">
        {{ t('infoBase.solvedContent.missing', { block: props.block }) }}
      </div>
      <div v-else-if="state.status === 'error'" class="solved-content-popup__state">
        {{ state.error.message }}
      </div>
      <template v-else>
        <SolvedContentRenderer
          class="solved-content-popup__content"
          :resolver="state.item.resolver"
          :solved-content="state.item.content"
        />
        <footer
          v-if="relatedContent.length || relatedContentFailed"
          class="solved-content-popup__related"
        >
          <span v-if="relatedContentFailed" role="status">
            {{ t('infoBase.solvedContent.relatedFailed') }}
          </span>
          <InkButton
            v-for="relation in relatedContent"
            :key="relation.id"
            :text="t(`infoBase.solvedContent.related.${relation.content}`)"
            @click="router.push({ name: 'solved-content', block: relation.to_ })"
          />
        </footer>
      </template>
    </section>
  </InkPopup>
</template>

<style lang="scss" scoped src="./SolvedContentPopup.scss" />
