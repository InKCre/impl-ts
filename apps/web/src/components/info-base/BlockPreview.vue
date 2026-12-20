<script setup lang="ts">
import { shallowRef, toRaw, watch } from 'vue'
import type { Block, Resolver } from '@inkcre/core'
import type { LimitFunction } from 'p-limit'
import { readerFor, type ResolvedView } from './reader'

const props = defineProps<{ block: Block; limit?: LimitFunction }>()
const preview = shallowRef<ResolvedView | null>()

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
          preview.value = { renderer: reader.previewRenderer, resolver, solvedContent }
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
  <component
    v-if="preview"
    :is="preview.renderer"
    :resolver="preview.resolver"
    :solved-content="preview.solvedContent"
  />
  <slot v-else :loading="preview === undefined" />
</template>
