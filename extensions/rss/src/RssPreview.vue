<script setup lang="ts">
import { computed } from 'vue'
import type { SolvedContentRendererProps } from '@inkcre/core'
import AttachmentPreview from '@inkcre/ext-dev-utils/AttachmentPreview'
import { useText } from './locale'
import { displayDate, enclosureName, safeHttpUrl } from './presentation'
import type { RssContent } from './schema'

const props = defineProps<SolvedContentRendererProps<RssContent>>()
const tr = useText()
const preview = computed(() => {
  const content = props.solvedContent
  if (content.kind === 'enclosure') return null
  const { root } = content
  const date =
    content.kind === 'item'
      ? content.root.authored_published_at || content.root.authored_updated_at
      : root.authored_updated_at
  const url = safeHttpUrl(
    content.kind === 'item' ? content.root.alternate_url : content.root.configured_url
  )
  return {
    title:
      root.title ||
      (content.kind === 'feed' ? content.root.configured_url : content.root.source_native_id) ||
      tr('Untitled article', '无标题文章'),
    excerpt: content.excerpt,
    source: url ? new URL(url).hostname : null,
    date,
  }
})
</script>

<template>
  <article v-if="preview" class="rss-preview">
    <strong dir="auto">{{ preview.title }}</strong>
    <p v-if="preview.excerpt" dir="auto">{{ preview.excerpt }}</p>
    <small v-if="preview.source || preview.date">
      {{ preview.source }}<span v-if="preview.source && preview.date"> · </span>
      <time v-if="preview.date" :datetime="preview.date">{{
        displayDate(preview.date, tr('en', 'zh'))
      }}</time>
    </small>
  </article>
  <AttachmentPreview
    v-else-if="solvedContent.kind === 'enclosure'"
    :name="enclosureName(solvedContent.root)"
    :media-type="solvedContent.root.declared_media_type"
    :size="solvedContent.root.declared_length"
  />
</template>

<style scoped>
.rss-preview {
  display: grid;
  min-width: 0;
  max-width: 36ch;
  gap: var(--sys-space-xs);
  color: var(--sys-color-text-base);
  overflow-wrap: anywhere;
}
strong,
p {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
strong {
  -webkit-line-clamp: 2;
}
p {
  margin: 0;
  -webkit-line-clamp: 3;
}
p,
small {
  color: var(--sys-color-text-subtle);
}
</style>
