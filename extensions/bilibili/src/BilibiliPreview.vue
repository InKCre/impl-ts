<script setup lang="ts">
import { computed } from 'vue'
import type { SolvedContentRendererProps } from '@inkcre/core'
import { recordTitle } from './schema.ts'
import { recordMetadata } from './record-metadata.ts'
import type { SolvedBilibili } from './resolver.ts'
const props = defineProps<SolvedContentRendererProps<SolvedBilibili>>()
const value = computed(() => props.solvedContent.value)
const description = computed(() =>
  value.value.kind === 'video' || value.value.kind === 'folder'
    ? value.value.record.description
    : undefined
)
</script>

<template>
  <article class="bilibili-preview">
    <strong>{{ recordTitle(value) }}</strong>
    <small>
      <span v-for="fact in recordMetadata(value)" :key="fact">{{ fact }}</span>
    </small>
    <p v-if="description">{{ description }}</p>
  </article>
</template>

<style scoped>
.bilibili-preview {
  display: grid;
  gap: var(--sys-space-xs);
  min-width: 0;
  max-width: 360px;
  color: var(--sys-color-text-base);
  overflow-wrap: anywhere;
}

strong,
p {
  margin: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

small {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sys-space-xs) var(--sys-space-md);
}

p,
small {
  color: var(--sys-color-text-subtle);
  font-size: var(--sys-font-body-sm-font-size, 0.875rem);
}
</style>
