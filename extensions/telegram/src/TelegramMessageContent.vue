<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import type { LegacyTelegramMessage } from './schema'
import { useText } from './locale'
import { mediaKind } from './presentation'

defineProps<SolvedContentRendererProps<LegacyTelegramMessage>>()
const tr = useText()
</script>

<template>
  <article class="telegram-message">
    <header>
      <strong>Telegram #{{ solvedContent.message_id }}</strong>
      <time :datetime="solvedContent.date">{{
        new Date(solvedContent.date).toLocaleString()
      }}</time>
    </header>
    <p v-if="solvedContent.text || solvedContent.caption" class="body">
      {{ solvedContent.text || solvedContent.caption }}
    </p>
    <small v-if="solvedContent.reply_to_message_id != null">
      {{ tr('In reply to message', '回复消息') }} #{{ solvedContent.reply_to_message_id }}
    </small>
    <small v-if="solvedContent.has_media">
      {{
        solvedContent.media_type
          ? mediaKind(solvedContent.media_type, tr)
          : tr('Attachment', '附件')
      }}
      · {{ tr('No archived file in this message', '此消息没有已归档的文件') }}
    </small>
  </article>
</template>

<style scoped>
.telegram-message {
  display: grid;
  gap: var(--sys-space-md);
  overflow-wrap: anywhere;
}

header {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sys-space-sm);
}

time,
small {
  color: var(--sys-color-text-subtle);
}

.body {
  margin: 0;
  white-space: pre-wrap;
}
</style>
