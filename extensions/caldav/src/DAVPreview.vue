<script setup lang="ts">
import { computed } from 'vue'
import { type SolvedContentRendererProps } from '@inkcre/core'
import { contentTitle, type DAVContent } from './content'
import { useText } from './locale'
import { useDAVLabels } from './record-labels'

const props = defineProps<SolvedContentRendererProps<DAVContent>>()
const tr = useText()
const { status, displayDate, kind } = useDAVLabels()
const title = computed(() => contentTitle(props.solvedContent) || tr('Untitled', '未命名'))
const item = computed(() =>
  props.solvedContent.kind === 'calendar' ? props.solvedContent.items[0] : null
)
const date = computed(() => item.value?.due ?? item.value?.start)
const shortText = computed(() => {
  const content = props.solvedContent
  if (content.kind === 'contact') {
    return (
      content.fields.find((field) => field.name === 'org')?.values[0]?.value ||
      content.fields.find((field) => field.name === 'email')?.values[0]?.value
    )
  }
  return content.kind === 'collection' ? content.description : item.value?.description
})
</script>

<template>
  <article class="dav-preview">
    <template v-if="solvedContent.kind === 'invalid'">
      <strong>{{ tr('Unreadable DAV record', '无法解析的 DAV 记录') }}</strong>
      <p>{{ tr('Open to inspect the DAV data.', '打开后可查看 DAV 数据。') }}</p>
    </template>
    <template v-else>
      <strong>{{ title }}</strong>
      <small>
        <span>{{ kind(solvedContent) }}</span>
        <span v-if="item?.status">{{ status(item.status) }}</span>
        <span v-if="solvedContent.kind === 'collection'">
          {{ solvedContent.members.length }} {{ tr('items', '项内容') }}
        </span>
      </small>
      <p v-if="date">
        <template v-if="item?.due">{{ tr('Due', '到期') }} · </template>
        <template v-if="date.dateOnly">{{ tr('All day', '全天') }} · </template>
        {{ displayDate(date) }}
      </p>
      <p v-if="shortText">{{ shortText }}</p>
      <small v-if="solvedContent.kind === 'calendar' && solvedContent.items.length > 1">
        {{ solvedContent.items.length }} {{ tr('calendar entries', '项日历记录') }}
      </small>
    </template>
  </article>
</template>

<style scoped>
.dav-preview {
  display: grid;
  gap: var(--sys-space-xs);
  min-width: 0;
  max-width: 360px;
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
