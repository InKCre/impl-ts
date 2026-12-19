<script setup lang="ts">
import { computed } from 'vue'

import type { Attachment } from '../attachment'

const props = defineProps<Attachment>()

const sizeLabel = computed(() => {
  const size = props.size
  if (size == null) return null
  const units = ['B', 'KiB', 'MiB', 'GiB']
  const exponent = size >= 1024 ** 3 ? 3 : size >= 1024 ** 2 ? 2 : size >= 1024 ? 1 : 0
  const formatted = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(
    size / 1024 ** exponent
  )
  return formatted + ' ' + units[exponent]
})
</script>

<template>
  <div class="attachment-preview">
    <strong>{{ name }}</strong>
    <small v-if="mediaType || sizeLabel">{{
      [mediaType, sizeLabel].filter(Boolean).join(' · ')
    }}</small>
  </div>
</template>

<style scoped>
.attachment-preview {
  display: grid;
  gap: var(--sys-space-xs);
  min-width: 0;
  overflow-wrap: anywhere;
}

small {
  color: var(--sys-color-text-subtle);
}
</style>
