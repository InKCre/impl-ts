<script setup lang="ts">
import { ref, watch } from 'vue'
import { getInfoBaseRouter } from '@inkcre/core'
import { InkButton, InkLoading } from '@inkcre/ui-web'
import { useText } from './locale'
import { displayDate } from './presentation'
import { loadFeedPage } from './relations'
import type { FeedItem } from './schema'

const props = defineProps<{ feedId: number }>()
const tr = useText()
const router = getInfoBaseRouter()
const items = ref<{ id: number; root: FeedItem }[]>([])
const nextCursor = ref<number>()
const loading = ref(false)
const failed = ref(false)
let request = 0

async function loadMore() {
  const current = ++request
  loading.value = true
  failed.value = false
  try {
    const page = await loadFeedPage(props.feedId, nextCursor.value)
    if (request !== current) return
    const added = new Set(items.value.map((item) => item.id))
    items.value.push(...page.items.filter((item) => !added.has(item.id)))
    nextCursor.value = page.nextCursor
  } catch {
    if (request === current) failed.value = true
  } finally {
    if (request === current) loading.value = false
  }
}

watch(
  () => props.feedId,
  (_, __, onCleanup) => {
    items.value = []
    nextCursor.value = undefined
    onCleanup(() => {
      request++
    })
    void loadMore()
  },
  { immediate: true }
)

function dateOf(item: FeedItem) {
  return item.authored_published_at || item.authored_updated_at
}
</script>

<template>
  <section class="feed-items">
    <h3>{{ tr('Saved articles', '已收入文章') }}</h3>
    <ul v-if="items.length">
      <li v-for="{ id, root } in items" :key="id">
        <button
          type="button"
          dir="auto"
          @click="router.push({ name: 'solved-content', block: id })"
        >
          {{
            root.title ||
            root.source_native_id ||
            root.alternate_url ||
            tr('Untitled article', '无标题文章')
          }}
        </button>
        <time v-if="dateOf(root)" :datetime="dateOf(root) || undefined">
          {{ displayDate(dateOf(root)!, tr('en', 'zh')) }}
        </time>
      </li>
    </ul>
    <InkLoading
      v-if="loading && !items.length"
      :label="tr('Loading saved articles', '正在读取已收入文章')"
    />
    <p v-else-if="failed" role="status">
      {{ tr('Could not load saved articles.', '无法读取已收入文章。') }}
    </p>
    <p v-else-if="!items.length && nextCursor === undefined">
      {{ tr('No saved articles.', '暂无已收入文章。') }}
    </p>
    <InkButton
      v-if="failed || nextCursor !== undefined"
      :text="failed ? tr('Retry', '重试') : tr('Load more', '加载更多')"
      size="sm"
      :is-loading="loading"
      @click="loadMore"
    />
  </section>
</template>

<style scoped>
.feed-items {
  display: grid;
  gap: var(--sys-space-sm);
  justify-items: start;
}
h3,
p,
ul {
  margin: 0;
}
h3 {
  font-size: var(--sys-font-title-md-font-size);
}
p,
time {
  color: var(--sys-color-text-subtle);
}
ul {
  list-style: none;
  padding: 0;
  width: 100%;
}
li {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--sys-space-xs) var(--sys-space-lg);
  padding: var(--sys-space-sm) 0;
  border-bottom: 1px solid var(--sys-color-border-base);
}
li:first-child {
  border-top: 1px solid var(--sys-color-border-base);
}
button {
  appearance: none;
  border: 0;
  padding: 0;
  background: none;
  color: inherit;
  font: inherit;
  font-weight: 600;
  text-align: start;
  overflow-wrap: anywhere;
  cursor: pointer;
}
button:hover,
button:focus-visible {
  text-decoration: underline;
}
time {
  font-size: var(--sys-font-body-sm-font-size);
}
</style>
