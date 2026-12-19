<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import AttachmentPreview from '@inkcre/ext-dev-utils/AttachmentPreview'
import type { LegacyTelegramMessage, SolvedTelegramAttachment } from './schema'
import { useText } from './locale'
import { attachmentName } from './presentation'

defineProps<SolvedContentRendererProps<SolvedTelegramAttachment | LegacyTelegramMessage>>()
const tr = useText()
</script>

<template>
  <article class="telegram-preview">
    <template v-if="'root' in solvedContent">
      <AttachmentPreview
        :name="attachmentName(solvedContent.root, tr)"
        :media-type="solvedContent.root.mime_type"
        :size="solvedContent.root.file_size"
      />
      <p v-if="solvedContent.caption?.text">{{ solvedContent.caption.text }}</p>
      <small>{{ resolver.block.created_at.toLocaleDateString() }}</small>
    </template>
    <template v-else>
      <strong>Telegram #{{ solvedContent.message_id }}</strong>
      <p v-if="solvedContent.text || solvedContent.caption">
        {{ solvedContent.text || solvedContent.caption }}
      </p>
      <small>{{ new Date(solvedContent.date).toLocaleDateString() }}</small>
    </template>
  </article>
</template>

<style scoped>
.telegram-preview {
  display: grid;
  gap: var(--sys-space-xs);
  min-width: 0;
  max-width: 24rem;
  overflow-wrap: anywhere;
}

p {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  margin: 0;
}

p,
small {
  color: var(--sys-color-text-subtle);
}
</style>
