<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { InkButton } from '@inkcre/ui-web'
import { getInfoBaseRouter, type SolvedContentRendererProps } from '@inkcre/core'
import BilibiliCover from './BilibiliCover.vue'
import { recordMetadata } from './record-metadata.ts'
import { recordTitle, safeWebUrl, videoUrl } from './schema.ts'
import type { BilibiliResolver, RelatedGroup, SolvedBilibili } from './resolver.ts'

const props = defineProps<SolvedContentRendererProps<SolvedBilibili, BilibiliResolver>>()
const router = getInfoBaseRouter()
const value = computed(() => props.solvedContent.value)
const title = computed(() => recordTitle(value.value))
const description = computed(() =>
  value.value.kind === 'video' || value.value.kind === 'folder'
    ? value.value.record.description
    : undefined
)
const original = computed(() => {
  const current = value.value
  if (current.kind === 'video') return videoUrl(current.record)
  if (current.kind === 'user') return `https://space.bilibili.com/${current.record.mid}`
  if (current.kind === 'folder') return `https://www.bilibili.com/list/ml${current.record.id}`
  return null
})
const groups = ref<RelatedGroup[]>([])
const loading = ref<RelatedGroup['role'] | null>(null)
const failedGroup = ref<RelatedGroup['role'] | null>(null)
let generation = 0
watch(
  () => props.solvedContent,
  (content) => {
    generation++
    groups.value = content.groups.map((group) => ({ ...group, items: [...group.items] }))
    failedGroup.value = null
    loading.value = null
  },
  { immediate: true }
)

async function more(group: RelatedGroup) {
  if (group.nextOffset === null || loading.value) return
  const epoch = generation
  loading.value = group.role
  failedGroup.value = null
  try {
    const next = await props.resolver.readGroup(group.role, group.nextOffset)
    if (epoch !== generation) return
    group.items.push(...next.items)
    group.nextOffset = next.nextOffset
  } catch {
    if (epoch === generation) failedGroup.value = group.role
  } finally {
    if (epoch === generation) loading.value = null
  }
}
</script>

<template>
  <article class="bilibili-content">
    <header class="bilibili-heading">
      <h2>{{ title }}</h2>
      <p class="bilibili-meta bilibili-meta-line">
        <span v-for="fact in recordMetadata(value)" :key="fact">{{ fact }}</span>
      </p>
    </header>
    <p
      v-if="value.kind === 'membership' && value.record.availability === 'unavailable'"
      class="bilibili-notice"
    >
      来源显示此收藏条目已失效，已保存的资料仍可查看。
    </p>
    <p v-if="description" class="bilibili-description">{{ description }}</p>
    <div v-if="original && safeWebUrl(original)" class="bilibili-actions">
      <a :href="original" target="_blank" rel="noopener noreferrer">在 B 站打开</a>
      <BilibiliCover
        v-if="value.kind === 'video'"
        :video-id="resolver.block.id"
        :cover-url="value.record.cover_url"
      />
    </div>
    <section v-for="group in groups" :key="group.role" class="bilibili-related">
      <h3>{{ group.title }}</h3>
      <ul v-if="group.items.length" role="list">
        <li
          v-for="item in group.items"
          :key="`${item.blockId}:${item.membership?.observed_at || ''}`"
        >
          <button
            class="bilibili-related-row"
            type="button"
            @click="router.push({ name: 'solved-content', block: item.blockId })"
          >
            <span class="bilibili-related-text">
              <strong>{{ recordTitle(item) }}</strong>
              <span v-if="item.membership?.availability === 'unavailable'" class="bilibili-meta">
                来源条目已失效
              </span>
              <span
                v-if="item.kind === 'video' && item.record.description"
                class="bilibili-row-description"
              >
                {{ item.record.description }}
              </span>
              <span v-if="item.membership?.favored_at" class="bilibili-meta">
                收藏于
                <time :datetime="item.membership.favored_at">
                  {{ new Date(item.membership.favored_at).toLocaleString() }}
                </time>
              </span>
            </span>
            <span class="bilibili-row-arrow" aria-hidden="true">→</span>
          </button>
        </li>
      </ul>
      <p v-else class="bilibili-meta">尚无已保存资料。</p>
      <div v-if="group.nextOffset !== null" class="bilibili-pagination">
        <InkButton
          text="读取更多"
          :aria-label="`读取更多 · ${group.title}`"
          :is-loading="loading === group.role"
          :disabled="loading !== null"
          @click="more(group)"
        />
        <p v-if="failedGroup === group.role" role="alert">无法读取更多已保存条目，请稍后重试。</p>
      </div>
    </section>
  </article>
</template>

<style scoped>
.bilibili-content {
  display: grid;
  gap: var(--sys-space-md);
  min-width: 0;
  color: var(--sys-color-text-base);
  overflow-wrap: anywhere;
}

.bilibili-heading,
.bilibili-related,
.bilibili-pagination {
  display: grid;
  gap: var(--sys-space-xs);
}

h2,
h3,
p {
  margin: 0;
}

h2 {
  font-size: var(--sys-font-title-lg-font-size, 1.375rem);
  font-weight: var(--sys-font-title-lg-font-weight, 600);
  line-height: var(--sys-font-title-lg-line-height, 1.4);
}

h3 {
  font-size: var(--sys-font-label-lg-font-size, 1rem);
}

.bilibili-meta,
.bilibili-row-description,
.bilibili-row-arrow {
  color: var(--sys-color-text-subtle);
  font-size: var(--sys-font-body-sm-font-size, 0.875rem);
}

.bilibili-meta-line {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sys-space-xs) var(--sys-space-md);
}

.bilibili-description {
  max-width: 70ch;
  white-space: pre-wrap;
  line-height: 1.65;
}

.bilibili-notice {
  padding: var(--sys-space-sm) var(--sys-space-md);
  border-inline-start: 2px solid var(--sys-color-border-strong);
  background: var(--sys-color-surface-subtle);
}

.bilibili-actions {
  display: grid;
  justify-items: start;
  gap: var(--sys-space-sm);
  min-width: 0;
}

a {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  color: inherit;
  text-underline-offset: 0.2em;
}

.bilibili-related {
  border-top: 1px solid var(--sys-color-border-subtle);
  padding-top: var(--sys-space-md);
}

.bilibili-related ul {
  padding: 0;
  margin: 0;
  list-style: none;
}

.bilibili-related li + li {
  border-top: 1px solid var(--sys-color-border-subtle);
}

.bilibili-related-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--sys-space-md);
  width: 100%;
  min-height: 44px;
  padding: var(--sys-space-sm);
  border: 0;
  background: transparent;
  color: inherit;
  text-align: start;
  font: inherit;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.bilibili-related-row:hover {
  background: var(--sys-color-surface-subtle);
}

:is(a, button):focus-visible {
  outline: 2px solid var(--sys-color-border-strong);
  outline-offset: 2px;
}

.bilibili-related-text {
  display: grid;
  gap: var(--sys-space-xs);
}

.bilibili-row-description {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.bilibili-pagination {
  justify-items: start;
}
</style>
