<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import AttachmentReader from '@inkcre/ext-dev-utils/AttachmentReader'
import { InkContentReader } from '@inkcre/ui-web'
import type { TelegramAttachmentResolver } from './resolver'
import type { SolvedTelegramAttachment } from './schema'
import { useText } from './locale'
import { attachmentName, mediaKind } from './presentation'

const props =
  defineProps<SolvedContentRendererProps<SolvedTelegramAttachment, TelegramAttachmentResolver>>()
const tr = useText()

function materialize() {
  return props.resolver.materializeAttachment()
}
</script>

<template>
  <article class="telegram-attachment">
    <header>
      <span>{{ mediaKind(solvedContent.root.kind, tr) }}</span>
      <time :datetime="resolver.block.created_at.toISOString()">
        {{ resolver.block.created_at.toLocaleString() }}
      </time>
    </header>
    <InkContentReader
      v-if="solvedContent.caption?.format === 'html'"
      :content="solvedContent.caption.body"
      format="html"
    />
    <p v-else-if="solvedContent.caption" class="caption">{{ solvedContent.caption.body }}</p>
    <AttachmentReader
      :key="resolver.block.id"
      :name="attachmentName(solvedContent.root, tr)"
      :media-type="solvedContent.root.mime_type"
      :size="solvedContent.root.file_size"
      :content-id="solvedContent.contentId"
      :materialize="materialize"
    />
    <p v-if="solvedContent.root.performer">{{ solvedContent.root.performer }}</p>
  </article>
</template>

<style scoped>
.telegram-attachment {
  display: grid;
  gap: var(--sys-space-md);
  overflow-wrap: anywhere;
}

header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sys-space-sm);
  color: var(--sys-color-text-subtle);
}

p {
  margin: 0;
}

.caption {
  white-space: pre-wrap;
}
</style>
