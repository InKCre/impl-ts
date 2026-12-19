<script setup lang="ts">
import { useMailLabels } from './labels'
import { computed } from 'vue'
import type { SolvedContentRendererProps } from '@inkcre/core'
import type { SolvedMailingList } from '../schema'
import { HTML_BODIES, htmlText } from '../newsletter'

const tr = useMailLabels()
const props = defineProps<SolvedContentRendererProps<string | SolvedMailingList>>()
const text = computed(() => {
  const content = props.solvedContent
  if (typeof content !== 'string') return content.root.name || content.root.list_id
  const text = HTML_BODIES.has(props.resolver.block.resolver) ? htmlText(content, false) : content
  return text.replace(/\s+/g, ' ').trim().slice(0, 180)
})
</script>

<template>
  <div v-if="typeof solvedContent !== 'string'" class="publication">
    <strong>{{ text }}</strong>
    <span>{{ tr('Archived messages', '已归档邮件') }} · {{ solvedContent.emails.length }}</span>
  </div>
  <p v-else>{{ text }}</p>
</template>

<style scoped lang="scss">
.publication {
  display: grid;
  gap: sys-var(space, xs);
  overflow-wrap: anywhere;
}
span {
  @include apply-font(body-sm);
  color: sys-var(color, text, subtle);
}
p {
  margin: 0;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 4;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
</style>
