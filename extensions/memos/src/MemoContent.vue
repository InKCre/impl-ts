<script setup lang="ts">
import { getInfoBaseRouter, type SolvedContentRendererProps } from '@inkcre/core'
import AttachmentReader from '@inkcre/ext-dev-utils/AttachmentReader'
import { InkButton, InkContentReader } from '@inkcre/ui-web'
import type { SolvedMemo } from './schema'
import { useText } from './locale'

defineProps<SolvedContentRendererProps<SolvedMemo>>()
const tr = useText()

function openMemo(id: number) {
  return getInfoBaseRouter().push({ name: 'solved-content', block: id })
}
</script>

<template>
  <article class="memo">
    <header>
      <time v-if="solvedContent.root.created_at" :datetime="solvedContent.root.created_at">
        {{ new Date(solvedContent.root.created_at).toLocaleString() }}
      </time>
      <span v-if="solvedContent.root.pinned">{{ tr('Pinned', '置顶') }}</span>
      <span v-if="solvedContent.root.archived">{{ tr('Archived', '已归档') }}</span>
    </header>
    <InkContentReader
      v-if="solvedContent.root.body"
      :content="solvedContent.root.body"
      format="markdown"
    />
    <section v-if="solvedContent.attachments.length">
      <h3>{{ tr('Attachments', '附件') }}</h3>
      <ul>
        <li v-for="file in solvedContent.attachments" :key="file.id">
          <AttachmentReader
            :name="file.root.filename"
            :media-type="file.root.media_type"
            :size="file.root.size"
            :content-id="file.contentId"
          />
        </li>
      </ul>
    </section>
    <section v-if="solvedContent.parentId != null || solvedContent.referenceIds.length">
      <h3>{{ tr('Related memos', '关联笔记') }}</h3>
      <div class="memo-links">
        <InkButton
          v-if="solvedContent.parentId != null"
          size="sm"
          :text="tr('Parent memo', '上级笔记') + ' #' + solvedContent.parentId"
          @click="openMemo(solvedContent.parentId!)"
        />
        <InkButton
          v-for="(id, index) in solvedContent.referenceIds"
          :key="index"
          size="sm"
          :text="tr('Referenced memo', '引用笔记') + ' #' + id"
          @click="openMemo(id)"
        />
      </div>
    </section>
  </article>
</template>

<style scoped>
.memo {
  display: grid;
  gap: var(--sys-space-lg);
  overflow-wrap: anywhere;
}

header,
.memo-links {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sys-space-sm);
}

header {
  color: var(--sys-color-text-subtle);
}

header:empty {
  display: none;
}

h3 {
  margin: 0 0 var(--sys-space-xs);
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
