<script setup lang="ts">
import { computed } from 'vue'
import { InkContentReader } from '@inkcre/ui-web'
import type { SolvedContentRendererProps } from '@inkcre/core'
import { fileFormatLabel, fileName } from './file-labels'
import type { LocalFileResolver } from './resolver'
import { peerFileLocation, type SolvedFile } from './schema'

const props = defineProps<SolvedContentRendererProps<SolvedFile, LocalFileResolver>>()
const location = computed(() => peerFileLocation(props.solvedContent.metadata.location))
const hasBody = computed(
  () => props.solvedContent.content !== null || props.solvedContent.text !== null
)
</script>

<template>
  <article class="file-content">
    <header>
      <h2>{{ fileName(location.path) }}</h2>
      <p class="file-meta">
        <span>{{ fileFormatLabel[solvedContent.metadata.format] }}</span>
        <span v-if="solvedContent.metadata.revision?.scope === 'main_document'">
          主文档文字（不含脚注、批注）
        </span>
        <span v-else-if="solvedContent.metadata.revision?.scope === 'text_layer'">文字层</span>
      </p>
    </header>
    <div
      v-if="!solvedContent.metadata.available || solvedContent.metadata.issue"
      class="file-notice"
    >
      <p v-if="!solvedContent.metadata.available">
        {{
          hasBody && !solvedContent.metadata.issue
            ? '原件已失效，仍可查看已收入的正文。'
            : '原件已失效。'
        }}
      </p>
      <p v-if="solvedContent.metadata.issue">{{ solvedContent.metadata.issue }}</p>
      <p v-if="solvedContent.metadata.issue && hasBody">以下为上次成功提取的正文。</p>
    </div>
    <details class="file-source">
      <summary>原件位置</summary>
      <dl>
        <div>
          <dt>路径</dt>
          <dd>
            <code>{{ location.path }}</code>
          </dd>
        </div>
        <div>
          <dt>Peer</dt>
          <dd>
            <code>{{ location.peer }}</code>
          </dd>
        </div>
      </dl>
    </details>
    <div class="file-body">
      <InkContentReader
        v-if="
          solvedContent.content !== null &&
          (solvedContent.format === 'html' || solvedContent.format === 'markdown')
        "
        :content="solvedContent.content"
        :format="solvedContent.format"
      />
      <div v-else-if="solvedContent.text" class="file-plain-text">{{ solvedContent.text }}</div>
      <p v-else class="file-meta">
        {{ solvedContent.text === '' ? '正文为空' : '尚无已收入正文' }}
      </p>
    </div>
  </article>
</template>

<style scoped>
.file-content {
  display: grid;
  gap: var(--sys-space-md);
  min-width: 0;
  color: var(--sys-color-text-base);
  overflow-wrap: anywhere;
}

h2,
p {
  margin: 0;
}

h2 {
  font-size: var(--sys-font-title-lg-font-size, 1.375rem);
  font-weight: var(--sys-font-title-lg-font-weight, 600);
  line-height: var(--sys-font-title-lg-line-height, 1.4);
}

header {
  display: grid;
  gap: var(--sys-space-xs);
}

.file-meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sys-space-xs) var(--sys-space-md);
}

.file-meta,
dt {
  color: var(--sys-color-text-subtle);
  font-size: var(--sys-font-body-sm-font-size, 0.875rem);
}

.file-notice {
  display: grid;
  gap: var(--sys-space-xs);
  padding: var(--sys-space-sm) var(--sys-space-md);
  border-inline-start: 2px solid var(--sys-color-border-strong);
  background: var(--sys-color-surface-subtle);
}

summary {
  width: fit-content;
  padding-block: var(--sys-space-xs);
  cursor: pointer;
}

summary:focus-visible {
  outline: 2px solid var(--sys-color-border-strong);
  outline-offset: 2px;
}

dl {
  display: grid;
  gap: var(--sys-space-xs);
  margin: var(--sys-space-xs) 0 0;
}

dl > div {
  display: grid;
  grid-template-columns: 3rem minmax(0, 1fr);
  gap: var(--sys-space-xs);
}

dd {
  margin: 0;
}

code {
  font-family: var(--sys-typo-family-mono, monospace);
  font-size: var(--sys-font-body-sm-font-size, 0.875rem);
}

.file-body {
  min-width: 0;
  max-width: 76ch;
  border-top: 1px solid var(--sys-color-border-subtle);
  padding-top: var(--sys-space-md);
}

.file-plain-text {
  white-space: pre-wrap;
  line-height: 1.65;
}
</style>
