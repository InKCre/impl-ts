<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { InkButton, InkLoading, InkPopup } from '@inkcre/ui-web'
import {
  Block,
  CORE_RESOLVER_IDS,
  getInfoBaseRouter,
  Relation,
  Resolver,
  UnknownResolverError,
} from '@inkcre/core'

import { extensionHostRestoreState } from '@/core'
import LoadMore from '@/components/LoadMore.vue'
import { useContinuation } from '@/composables/use-continuation'
import SolvedContentRenderer from '@/components/info-base/SolvedContentRenderer/SolvedContentRenderer.vue'
import type { SolvedContentPopupProps } from './SolvedContentPopup'

const props = defineProps<SolvedContentPopupProps>()
const { t } = useI18n()
const router = getInfoBaseRouter()

const open = ref(true)
const status = ref<'loading' | 'restoring' | 'success' | 'missing' | 'error'>('loading')
const resolver = shallowRef<Resolver | null>(null)
const solvedContent = shallowRef<unknown>(null)
const error = shallowRef<Error | null>(null)
const relatedContent = shallowRef<Relation[]>([])
const related = useContinuation<{ block: number; cursor?: number }>()
const RELATED_PAGE_SIZE = 20
const loaded = shallowRef<{ block: Block; refresh: boolean }>()
const refreshCount = ref(0)

function loadRelatedContent() {
  return related.advance(
    ({ block, cursor }) =>
      Relation.getEndpointPage({
        blockIds: [block],
        endpoint: 'from_',
        contents: ['origin', 'annotation'],
        cursor,
        limit: RELATED_PAGE_SIZE + 1,
      }),
    (relations) => {
      const page = relations.slice(0, RELATED_PAGE_SIZE)
      relatedContent.value = [...relatedContent.value, ...page]
      const last = page.at(-1)
      if (relations.length > page.length && last) return { block: last.from_, cursor: last.id }
      return null
    }
  )
}

function failed(cause: unknown): void {
  error.value = cause instanceof Error ? cause : new Error(String(cause))
  status.value = 'error'
}

// Keep the fetched block while its extension starts or the registration changes.
watch(
  [() => props.block, refreshCount],
  async ([id], [previousId], onCleanup) => {
    let active = true
    onCleanup(() => {
      active = false
    })
    loaded.value = undefined
    status.value = 'loading'
    error.value = null
    try {
      const block = await Block.find(id)
      if (!active) return
      if (block) loaded.value = { block, refresh: id === previousId }
      else status.value = 'missing'
    } catch (cause) {
      if (active) failed(cause)
    }
  },
  { immediate: true }
)

watch(
  () => {
    const request = loaded.value
    if (!request) return
    const reader = Resolver.findClass(request.block.resolver)
    if (!reader && ['idle', 'restoring'].includes(extensionHostRestoreState.value))
      return 'restoring'
    return { ...request, reader }
  },
  async (request, _, onCleanup) => {
    if (!request) return
    if (request === 'restoring') {
      status.value = 'restoring'
      return
    }
    const { block, refresh, reader } = request
    if (!reader) {
      failed(new UnknownResolverError(block.resolver))
      return
    }

    status.value = 'loading'
    let active = true
    onCleanup(() => {
      active = false
      void resolver.value?.dispose()
      resolver.value = null
      solvedContent.value = null
      relatedContent.value = []
      related.reset()
    })

    let next: Resolver | undefined
    try {
      next = new reader(block)
      const solved = await next.getSolvedContent({ refresh, materializeMissing: false })
      if (!active) {
        await next.dispose()
        return
      }
      resolver.value = next
      solvedContent.value = solved
      status.value = 'success'
      if (CORE_RESOLVER_IDS.some((id) => id === block.resolver)) {
        related.reset({ block: block.id })
        void loadRelatedContent()
      }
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
            :disabled="status === 'loading' || status === 'restoring'"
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
        v-if="status === 'loading' || status === 'restoring'"
        class="solved-content-popup__state"
      >
        <InkLoading
          :label="
            status === 'restoring'
              ? t('infoBase.solvedContent.loadingExtension')
              : t('infoBase.solvedContent.loadingContent')
          "
        />
      </div>
      <div v-else-if="status === 'missing'" class="solved-content-popup__state">
        {{ t('infoBase.solvedContent.missing', { block: props.block }) }}
      </div>
      <div v-else-if="status === 'error'" class="solved-content-popup__state">
        {{
          error instanceof UnknownResolverError
            ? t('infoBase.solvedContent.unavailable', { resolver: error.resolverId })
            : error?.message
        }}
      </div>
      <template v-else-if="resolver">
        <SolvedContentRenderer
          class="solved-content-popup__content"
          :resolver="resolver"
          :solved-content="solvedContent"
        />
        <footer
          v-if="relatedContent.length || related.state.failed"
          class="solved-content-popup__related"
        >
          <InkButton
            v-for="relation in relatedContent"
            :key="relation.id"
            :text="t(`infoBase.solvedContent.related.${relation.content}`)"
            @click="router.push({ name: 'solved-content', block: relation.to_ })"
          />
          <LoadMore :state="related.state" @load="loadRelatedContent" />
        </footer>
      </template>
    </section>
  </InkPopup>
</template>

<style lang="scss" scoped src="./SolvedContentPopup.scss" />
