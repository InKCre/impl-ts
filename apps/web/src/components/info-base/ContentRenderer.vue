<script setup lang="ts">
import { computed } from 'vue'
import { Resolver, type SolvedContentRendererProps } from '@inkcre/core'

const props = defineProps<SolvedContentRendererProps & { preview?: boolean }>()
const renderer = computed(() => {
  const model = Resolver.getClass(props.resolver.block.resolver)
  return props.preview ? model.previewRenderer : model.solvedContentRenderer
})
</script>

<template>
  <component :is="renderer" :resolver="resolver" :solved-content="solvedContent" />
</template>
