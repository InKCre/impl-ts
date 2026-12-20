<script setup lang="ts">
import { shallowRef, toRaw, watch } from 'vue'
import type { Block, Resolver, SolvedContentRendererProps } from '@inkcre/core'
import type { LimitFunction } from 'p-limit'
import ContentRenderer from './ContentRenderer.vue'
import { readerFor } from './reader'

const props = defineProps<{ block: Block; limit?: LimitFunction }>()
const preview = shallowRef<SolvedContentRendererProps | null>()

watch(
  [() => props.block, () => readerFor(props.block)],
  async ([block, reader], _, onCleanup) => {
    preview.value = undefined
    if (reader === 'restoring') return
    if (!reader) {
      preview.value = null
      return
    }

    let active = true
    onCleanup(() => {
      active = false
      void preview.value?.resolver.dispose()
    })
    const load = async () => {
      if (!active) return
      let resolver: Resolver | undefined
      try {
        resolver = new reader(toRaw(block))
        const solvedContent = await (resolver.getPreviewContent?.() ??
          resolver.getSolvedContent({ materializeMissing: false }))
        if (active) {
          preview.value = { resolver, solvedContent }
          return
        }
      } catch (cause) {
        if (active) {
          console.warn('[InfoBase] Block preview unavailable', block.id, cause)
          preview.value = null
        }
      }
      await resolver?.dispose()
    }
    await (props.limit ? props.limit(load) : load())
  },
  { immediate: true }
)
</script>

<template>
  <ContentRenderer v-if="preview" preview v-bind="preview" />
  <slot v-else :loading="preview === undefined" />
</template>
