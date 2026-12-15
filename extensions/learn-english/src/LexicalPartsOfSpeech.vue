<script setup lang="ts">
import { useText } from './locale'
import type { PartOfSpeech } from './schema'

defineProps<{ parts: PartOfSpeech[] }>()
const tr = useText()
const names: Record<PartOfSpeech, string> = {
  noun: '名词',
  verb: '动词',
  adjective: '形容词',
  adverb: '副词',
  pronoun: '代词',
  preposition: '介词',
  conjunction: '连词',
  interjection: '感叹词',
  determiner: '限定词',
  article: '冠词',
  numeral: '数词',
  particle: '小品词',
}
</script>

<template>
  <ul v-if="parts.length" :aria-label="tr('Parts of speech', '词性')" role="list">
    <li v-for="part in new Set(parts)" :key="part">{{ tr(part, names[part]) }}</li>
  </ul>
</template>

<style scoped>
ul {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sys-space-xs) var(--sys-space-sm);
  list-style: none;
  padding: 0;
  margin: 0;
  font-size: var(--sys-font-label-md-font-size);
  color: var(--sys-color-text-subtle);
}
li {
  padding-inline: var(--sys-space-xs);
  border: 1px solid var(--sys-color-border-base);
}
</style>
