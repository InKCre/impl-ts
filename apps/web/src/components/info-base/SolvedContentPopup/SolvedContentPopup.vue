<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'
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

import { readerFor, type ResolvedView } from '../reader'
import { useInspector, type Inspection } from '../use-inspector'

const props = defineProps<{ block: BlockRef }>()
const { t } = useI18n()
const router = getInfoBaseRouter()

const open = ref(true)
type Reading = Inspection<ResolvedView> | { status: 'restoring' }
const state = shallowRef<Reading>({ status: 'loading' })
const relatedContent = shallowRef<Relation[]>([])
const relatedContentFailed = ref(false)
const { state: loaded, retry: refreshCount } = useInspector(() => props.block, Block)

async function loadRelatedContent(owner: Resolver): Promise<void> {
  try {
    const relations = await Relation.getEndpointPage({
      blockIds: [owner.block.id],
      endpoint: 'from_',
      contents: ['origin', 'annotation'],
      limit: 20,
    })
    if (state.value.status === 'success' && state.value.resolver === owner)
      relatedContent.value = relations
  } catch {
    if (state.value.status === 'success' && state.value.resolver === owner)
      relatedContentFailed.value = true
  }
}

function failed(cause: unknown): void {
  state.value = {
    status: 'error',
    error: cause instanceof Error ? cause : new Error(String(cause)),
  }
}

watch(
  () => {
    const source = loaded.value
    return source.status === 'success' ? { ...source, reader: readerFor(source.item) } : source
  },
  async (request, _, onCleanup) => {
    if (request.status !== 'success') {
      state.value = request
      return
    }
    const { item: block, refresh, reader } = request
    if (reader === 'restoring') {
      state.value = { status: 'restoring' }
      return
    }
    if (!reader) {
      failed(new UnknownResolverError(block.resolver))
      return
    }

    state.value = { status: 'loading' }
    let active = true
    onCleanup(() => {
      active = false
      relatedContent.value = []
      relatedContentFailed.value = false
    })

    let next: Resolver | undefined
    try {
      next = new reader(block)
      const solvedContent = await next.getSolvedContent({ refresh, materializeMissing: false })
      if (!active) {
        await next.dispose()
        return
      }
      const owner = next
      onCleanup(() => void owner.dispose())
      state.value = {
        status: 'success',
        renderer: reader.solvedContentRenderer,
        resolver: owner,
        solvedContent,
      }
      if (CORE_RESOLVER_IDS.some((id) => id === block.resolver)) void loadRelatedContent(next)
    } catch (cause) {
      await next?.dispose()
      if (active) failed(cause)
    }
  }
)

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
            :disabled="state.status === 'loading' || state.status === 'restoring'"
            @click="refreshCount++"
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

      <div
        v-if="state.status === 'loading' || state.status === 'restoring'"
        class="solved-content-popup__state"
      >
        <InkLoading
          :label="
            state.status === 'restoring'
              ? t('infoBase.solvedContent.loadingExtension')
              : t('infoBase.solvedContent.loadingContent')
          "
        />
      </div>
      <div v-else-if="state.status === 'missing'" class="solved-content-popup__state">
        {{ t('infoBase.solvedContent.missing', { block: props.block }) }}
      </div>
      <div v-else-if="state.status === 'error'" class="solved-content-popup__state">
        {{
          state.error instanceof UnknownResolverError
            ? t('infoBase.solvedContent.unavailable', { resolver: state.error.resolverId })
            : state.error.message
        }}
      </div>
      <template v-else-if="state.status === 'success'">
        <component
          :is="state.renderer"
          class="solved-content-popup__content"
          :resolver="state.resolver"
          :solved-content="state.solvedContent"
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
