<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { getInfoBaseRouter, type SolvedContentRendererProps } from '@inkcre/core'
import { InkButton, InkContentReader, InkLoading } from '@inkcre/ui-web'
import AttachmentPreview from '@inkcre/ext-dev-utils/AttachmentPreview'
import AttachmentReader from '@inkcre/ext-dev-utils/AttachmentReader'
import FeedItems from './FeedItems.vue'
import { useText } from './locale'
import { displayDate, enclosureName, itemBody, readingBody, safeHttpUrl } from './presentation'
import { enclosureContent, loadItemLinks, savedArticle, type ItemLinks } from './relations'
import type { RssContent } from './schema'

const props = defineProps<SolvedContentRendererProps<RssContent>>()
const tr = useText()
const router = getInfoBaseRouter()
const links = ref<ItemLinks | null>(null)
const fullText = ref<string | null>(null)
const contentId = ref<number | null>(null)
const loading = ref(false)
const failed = ref(false)
const retry = ref(0)

watch(
  [() => props.resolver, () => props.solvedContent.kind, retry],
  async ([resolver, kind, attempt], _, onCleanup) => {
    let active = true
    onCleanup(() => {
      active = false
    })
    failed.value = false
    if (kind === 'feed') return
    loading.value = true
    try {
      if (kind === 'enclosure') {
        const id = await enclosureContent(resolver, attempt > 0)
        if (active) contentId.value = id
      } else {
        const relations = await resolver.getRelations({ includeIn: false, refresh: attempt > 0 })
        const [article, related] = await Promise.allSettled([
          savedArticle(relations),
          loadItemLinks(relations),
        ])
        if (!active) return
        if (article.status === 'fulfilled') fullText.value = article.value
        if (related.status === 'fulfilled') links.value = related.value
        failed.value = article.status === 'rejected' || related.status === 'rejected'
      }
    } catch {
      if (active) failed.value = true
    } finally {
      if (active) loading.value = false
    }
  },
  { immediate: true }
)

const feed = computed(() => (props.solvedContent.kind === 'feed' ? props.solvedContent.root : null))
const item = computed(() => (props.solvedContent.kind === 'item' ? props.solvedContent.root : null))
const enclosure = computed(() =>
  props.solvedContent.kind === 'enclosure' ? props.solvedContent.root : null
)
const feedDescription = computed(() => readingBody(feed.value?.description))
const body = computed(() => {
  if (fullText.value) return { content: fullText.value, format: 'text' as const }
  return item.value ? itemBody(item.value) : null
})
const date = computed(() => item.value?.authored_published_at || item.value?.authored_updated_at)
const website = computed(() => safeHttpUrl(feed.value?.home_url))
const source = computed(() =>
  safeHttpUrl(feed.value?.configured_url ?? item.value?.alternate_url ?? enclosure.value?.url)
)
const authorNames = computed(() =>
  item.value?.authors
    .map(({ name, email, url }) => name || email || url)
    .filter(Boolean)
    .join(', ')
)

function openBlock(id: number) {
  void router.push({ name: 'solved-content', block: id })
}
</script>

<template>
  <article class="rss-content">
    <template v-if="feed">
      <header>
        <h2 dir="auto">{{ feed.title || feed.configured_url }}</h2>
        <p class="meta">
          {{ feed.family.toUpperCase() }}<span v-if="feed.language"> · {{ feed.language }}</span>
        </p>
      </header>
      <InkContentReader
        v-if="feedDescription?.format === 'html'"
        :content="feedDescription.content"
        format="html"
      />
      <p v-else-if="feedDescription" class="plain-body" dir="auto">{{ feedDescription.content }}</p>
      <FeedItems :feed-id="resolver.block.id" />
      <footer v-if="website || source" class="links">
        <a v-if="website" :href="website" target="_blank" rel="noopener noreferrer">{{
          tr('Visit website', '访问网站')
        }}</a>
        <a v-if="source" :href="source" target="_blank" rel="noopener noreferrer">{{
          tr('Open feed URL', '打开订阅地址')
        }}</a>
      </footer>
      <details v-if="feed.authored_updated_at || feed.declared_self_url || feed.source_native_id">
        <summary>{{ tr('Feed details', '订阅源详情') }}</summary>
        <dl>
          <template v-if="feed.authored_updated_at">
            <dt>{{ tr('Updated', '更新时间') }}</dt>
            <dd>{{ displayDate(feed.authored_updated_at, tr('en', 'zh')) }}</dd>
          </template>
          <template v-if="feed.declared_self_url">
            <dt>{{ tr('Declared URL', '声明的订阅地址') }}</dt>
            <dd>{{ feed.declared_self_url }}</dd>
          </template>
          <template v-if="feed.source_native_id">
            <dt>{{ tr('Source ID', '来源标识') }}</dt>
            <dd>{{ feed.source_native_id }}</dd>
          </template>
        </dl>
      </details>
    </template>

    <template v-else-if="item">
      <header>
        <h2 dir="auto">
          {{ item.title || item.source_native_id || tr('Untitled article', '无标题文章') }}
        </h2>
        <p v-if="authorNames || date" class="meta">
          <span v-if="authorNames" dir="auto">{{ authorNames }}</span
          ><span v-if="authorNames && date"> · </span>
          <time v-if="date" :datetime="date">{{ displayDate(date, tr('en', 'zh')) }}</time>
        </p>
      </header>
      <InkLoading
        v-if="loading && !body"
        :label="tr('Loading saved article', '正在读取已收入正文')"
      />
      <InkContentReader v-else-if="body?.format === 'html'" :content="body.content" format="html" />
      <p v-else-if="body" class="plain-body" dir="auto">{{ body.content }}</p>
      <p v-else class="meta">{{ tr('No article text has been saved.', '暂无已收入的正文。') }}</p>
      <section v-if="links?.enclosures.length" class="related">
        <h3>{{ tr('Attachments', '附件') }}</h3>
        <div v-for="{ id, root } in links.enclosures" :key="id" class="related-row">
          <AttachmentPreview
            :name="enclosureName(root)"
            :media-type="root.declared_media_type"
            :size="root.declared_length"
          />
          <InkButton
            size="sm"
            :text="tr('Open', '打开')"
            :aria-label="tr('Open attachment', '打开附件') + ' · ' + enclosureName(root)"
            @click="openBlock(id)"
          />
        </div>
      </section>
      <footer v-if="source || links?.feed" class="links">
        <InkButton
          v-if="links?.feed"
          size="sm"
          :text="links.feed.title"
          :aria-label="tr('Open feed', '打开订阅源') + ' · ' + links.feed.title"
          @click="openBlock(links.feed.id)"
        />
        <a v-if="source" :href="source" target="_blank" rel="noopener noreferrer">{{
          tr('Open original', '打开原文')
        }}</a>
      </footer>
      <details
        v-if="
          item.categories.length ||
          item.source_native_id ||
          (item.authored_published_at && item.authored_updated_at)
        "
      >
        <summary>{{ tr('Article details', '文章详情') }}</summary>
        <dl>
          <template v-if="item.categories.length">
            <dt>{{ tr('Categories', '分类') }}</dt>
            <dd>{{ item.categories.join(' · ') }}</dd>
          </template>
          <template v-if="item.source_native_id">
            <dt>{{ tr('Source ID', '来源标识') }}</dt>
            <dd>{{ item.source_native_id }}</dd>
          </template>
          <template v-if="item.authored_published_at && item.authored_updated_at">
            <dt>{{ tr('Updated', '更新时间') }}</dt>
            <dd>{{ displayDate(item.authored_updated_at, tr('en', 'zh')) }}</dd>
          </template>
        </dl>
      </details>
    </template>

    <template v-else-if="enclosure">
      <InkLoading v-if="loading" :label="tr('Loading attachment', '正在读取附件')" />
      <AttachmentReader
        v-else
        :name="enclosureName(enclosure)"
        :media-type="enclosure.declared_media_type"
        :size="enclosure.declared_length"
        :content-id="contentId"
      />
      <footer v-if="source" class="links">
        <a :href="source" target="_blank" rel="noopener noreferrer">{{
          tr('Open original attachment', '打开源附件')
        }}</a>
      </footer>
    </template>

    <div v-if="failed" class="links" role="status">
      <p class="meta">
        {{ tr('Some saved content could not be loaded.', '部分已收入内容无法读取。') }}
      </p>
      <InkButton size="sm" :text="tr('Retry', '重试')" :is-loading="loading" @click="retry++" />
    </div>
  </article>
</template>

<style scoped>
.rss-content {
  display: grid;
  max-width: 70ch;
  min-width: 0;
  gap: var(--sys-space-lg);
  color: var(--sys-color-text-base);
  overflow-wrap: anywhere;
}
header {
  display: grid;
  gap: var(--sys-space-xs);
}
h2,
h3,
p,
dd {
  margin: 0;
}
h2 {
  font-size: var(--sys-font-title-lg-font-size);
  line-height: var(--sys-font-title-lg-line-height);
}
h3 {
  font-size: var(--sys-font-title-md-font-size);
}
.meta,
dt,
summary {
  color: var(--sys-color-text-subtle);
}
.meta,
dt,
summary {
  font-size: var(--sys-font-body-sm-font-size);
}
.plain-body {
  white-space: pre-wrap;
  line-height: 1.7;
}
.links,
.related-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--sys-space-sm) var(--sys-space-md);
}
.links a {
  color: inherit;
  text-underline-offset: 0.2em;
}
.related {
  display: grid;
  gap: var(--sys-space-xs);
}
.related-row {
  justify-content: space-between;
  border-bottom: 1px solid var(--sys-color-border-base);
  padding-block: var(--sys-space-sm);
}
details {
  border-top: 1px solid var(--sys-color-border-base);
  padding-block-start: var(--sys-space-sm);
}
summary {
  cursor: pointer;
}
dl {
  display: grid;
  grid-template-columns: minmax(5rem, max-content) minmax(0, 1fr);
  gap: var(--sys-space-xs) var(--sys-space-md);
  margin-block-end: 0;
}
</style>
