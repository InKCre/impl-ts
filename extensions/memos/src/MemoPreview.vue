<script setup lang="ts">
import { computed } from 'vue'
import type { SolvedContentRendererProps } from '@inkcre/core'
import type { SolvedMemo } from './schema'
import { useText } from './locale'

const props = defineProps<SolvedContentRendererProps<SolvedMemo>>()
const tr = useText()
const lines = computed(() => props.solvedContent.root.body.trim().split(/\n+/))
const title = computed(() => lines.value[0]?.replace(/^#{1,6}\s+/, '').trim())
</script>

<template>
  <article class="memo-preview">
    <strong>{{ title || tr('Memo', '笔记') }}</strong>
    <p v-if="lines.length > 1">{{ lines.slice(1).join(' ') }}</p>
    <small v-if="solvedContent.root.created_at">
      {{ new Date(solvedContent.root.created_at).toLocaleDateString() }}
    </small>
  </article>
</template>

<style scoped>
.memo-preview {
  display: grid;
  gap: var(--sys-space-xs);
  min-width: 0;
  max-width: 24rem;
  overflow-wrap: anywhere;
}

strong,
p {
  margin: 0;
  overflow: hidden;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

p,
small {
  color: var(--sys-color-text-subtle);
}
</style>
