<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import AttachmentPreview from '@inkcre/ext-dev-utils/AttachmentPreview'
import type { SolvedMemoAttachment } from './schema'

defineProps<SolvedContentRendererProps<SolvedMemoAttachment>>()
</script>

<template>
  <AttachmentPreview
    :name="solvedContent.root.filename"
    :media-type="solvedContent.root.media_type"
    :size="solvedContent.root.size"
  />
</template>
