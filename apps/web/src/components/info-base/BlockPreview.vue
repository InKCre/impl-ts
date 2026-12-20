<script setup lang="ts">
import { shallowRef, toRaw, watch } from 'vue'
import {
  ResolverCache,
  type Block,
  type Relation,
  type SolvedContentRendererProps,
} from '@inkcre/core'
import type { LimitFunction } from 'p-limit'
import ContentRenderer from './ContentRenderer.vue'
import { readerFor } from './reader'

const props = defineProps<{ block: Block; relations?: Relation[]; limit?: LimitFunction }>()
const preview = shallowRef<SolvedContentRendererProps | null>()

watch(
  [() => props.block, () => readerFor(props.block), () => props.relations],
  async ([block, reader, relations], _, onCleanup) => {
    preview.value = undefined
    if (reader === 'restoring') return
    if (!reader) {
      preview.value = null
      return
    }

    let active = true
    onCleanup(() => {
      active = false
    })
    async function load() {
      if (!active) return
      try {
        const resolver = await ResolverCache.getResolver(toRaw(block), toRaw(relations))
        const solvedContent = await resolver.getSolvedContent({ materializeMissing: false })
        if (active) preview.value = { resolver, solvedContent }
      } catch (cause) {
        if (!active) return
        console.warn('[InfoBase] Block preview unavailable', block.id, cause)
        preview.value = null
      }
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
