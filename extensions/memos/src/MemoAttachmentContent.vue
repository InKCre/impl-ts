<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import AttachmentReader from '@inkcre/ext-dev-utils/AttachmentReader'
import type { SolvedMemoAttachment } from './schema'

defineProps<SolvedContentRendererProps<SolvedMemoAttachment>>()
</script>

<template>
  <AttachmentReader
    :name="solvedContent.root.filename"
    :media-type="solvedContent.root.media_type"
    :size="solvedContent.root.size"
    :content-id="solvedContent.contentId"
  />
</template>
