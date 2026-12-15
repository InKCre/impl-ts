<script setup lang="ts">
import type { SolvedContentRendererProps } from '@inkcre/core'
import AttachmentPreview from '@inkcre/ext-dev-utils/AttachmentPreview'
import type { MailMimePartResolver } from '../../resolver'
import type { SolvedMimePart } from '../../schema'
import { useMailLabels } from '../labels'

defineProps<SolvedContentRendererProps<SolvedMimePart, MailMimePartResolver>>()
const tr = useMailLabels()
</script>

<template>
  <AttachmentPreview
    :name="
      solvedContent.root.filename || solvedContent.root.description || tr('Attachment', '附件')
    "
    :media-type="solvedContent.root.media_type"
  />
</template>
