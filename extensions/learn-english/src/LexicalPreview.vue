<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import LexicalPartsOfSpeech from './LexicalPartsOfSpeech.vue'
import type { LexicalItem } from './schema'

defineProps<SolvedContentRendererProps<LexicalItem>>()
</script>

<template>
  <article class="lexical-preview">
    <strong dir="auto" lang="en">{{ solvedContent.text }}</strong>
    <LexicalPartsOfSpeech :parts="solvedContent.pos" />
  </article>
</template>

<style scoped>
.lexical-preview {
  display: grid;
  min-width: 0;
  max-width: 36ch;
  gap: var(--sys-space-xs);
  color: var(--sys-color-text-base);
  overflow-wrap: anywhere;
}
strong {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
}
</style>
