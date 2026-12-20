<script setup lang="ts">
import { computed } from 'vue'
import type { SolvedContentRendererProps } from '@inkcre/core'
import { fileFormatLabel, fileName } from './file-labels'
import type { LocalFileResolver } from './resolver'
import { peerFileLocation, type SolvedFile } from './schema'

const props = defineProps<SolvedContentRendererProps<SolvedFile, LocalFileResolver>>()
const name = computed(() => fileName(peerFileLocation(props.solvedContent.metadata.location).path))
</script>

<template>
  <article class="file-preview">
    <strong>{{ name }}</strong>
    <small>
      <span>{{ fileFormatLabel[solvedContent.metadata.format] }}</span>
      <span v-if="!solvedContent.metadata.available">原件失效</span>
      <span v-if="solvedContent.metadata.issue">提取失败</span>
    </small>
    <p>{{ solvedContent.text || (solvedContent.text === '' ? '正文为空' : '尚无已收入正文') }}</p>
  </article>
</template>

<style scoped>
.file-preview {
  display: grid;
  gap: var(--sys-space-xs);
  max-width: 360px;
  min-width: 0;
  color: var(--sys-color-text-base);
  overflow-wrap: anywhere;
}

p,
strong {
  margin: 0;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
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
