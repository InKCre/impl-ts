<script setup lang="ts">
import { getInfoBaseRouter, type SolvedContentRendererProps } from '@inkcre/core'
import { safeHttpUrl, type DAVContent } from './content'
import { useText } from './locale'
import { useDAVLabels } from './record-labels'

defineProps<SolvedContentRendererProps<DAVContent>>()
const tr = useText()
const { status, displayDate, kind } = useDAVLabels()
function label(name: string) {
  const labels: Record<string, [string, string]> = {
    tel: ['Phone', '电话'],
    email: ['Email', '邮箱'],
    adr: ['Address', '地址'],
    org: ['Organization', '组织'],
    title: ['Job title', '职务'],
    bday: ['Birthday', '生日'],
    note: ['Notes', '备注'],
    url: ['Website', '网站'],
    photo: ['Photo', '照片'],
    logo: ['Logo', '标志'],
    sound: ['Audio', '音频'],
    attach: ['Attachment', '附件'],
    description: ['Description', '正文'],
    'related-to': ['Related item', '关联对象'],
  }
  const value = Object.prototype.hasOwnProperty.call(labels, name) ? labels[name] : undefined
  return value ? tr(...value) : name
}
</script>

<template>
  <article class="dav-content">
    <p v-if="solvedContent.kind === 'invalid'" class="dav-notice" role="alert">
      {{
        tr(
          'This record could not be parsed. Its original content remains available below.',
          '无法解析此记录。完整原文仍保留在下方。'
        )
      }}
    </p>

    <template v-else-if="solvedContent.kind === 'calendar'">
      <section v-for="(item, index) in solvedContent.items" :key="index" class="calendar-item">
        <header class="dav-heading">
          <h2>{{ item.title || tr('Untitled', '未命名') }}</h2>
          <p class="dav-meta">
            <span>{{ item.kind === 'vtodo' ? tr('Task', '任务') : tr('Event', '日程') }}</span>
            <span v-if="item.status" class="dav-status">{{ status(item.status) }}</span>
            <span v-if="item.progress">{{ tr('Progress', '进度') }} {{ item.progress }}%</span>
            <span v-if="item.recurrenceId">{{ tr('Recurrence exception', '重复例外') }}</span>
            <span v-else-if="item.recurrence.length">{{ tr('Recurring series', '重复系列') }}</span>
          </p>
        </header>
        <p v-if="item.description" class="description">{{ item.description }}</p>
        <dl>
          <div v-if="item.start">
            <dt>
              {{
                item.start.dateOnly ? tr('Starts · all day', '开始 · 全天') : tr('Starts', '开始')
              }}
            </dt>
            <dd>{{ displayDate(item.start) }}</dd>
          </div>
          <div v-if="item.end">
            <dt>
              {{
                item.end.dateOnly ? tr('Ends · exclusive', '结束 · 不含该日') : tr('Ends', '结束')
              }}
            </dt>
            <dd>{{ displayDate(item.end) }}</dd>
          </div>
          <div v-if="item.duration">
            <dt>{{ tr('Duration', '时长') }}</dt>
            <dd>{{ item.duration }}</dd>
          </div>
          <div v-if="item.due">
            <dt>
              {{ item.due.dateOnly ? tr('Due · all day', '到期 · 全天') : tr('Due', '到期') }}
            </dt>
            <dd>{{ displayDate(item.due) }}</dd>
          </div>
          <div v-if="item.completed">
            <dt>{{ tr('Completed', '完成时间') }}</dt>
            <dd>{{ displayDate(item.completed) }}</dd>
          </div>
          <div v-if="item.recurrenceId">
            <dt>{{ tr('Original occurrence', '原始发生时间') }}</dt>
            <dd>{{ displayDate(item.recurrenceId) }}</dd>
          </div>
          <div v-if="item.location">
            <dt>{{ tr('Location', '地点') }}</dt>
            <dd>{{ item.location }}</dd>
          </div>
          <div v-if="item.priority && item.priority !== '0'">
            <dt>{{ tr('Priority', '优先级') }}</dt>
            <dd>
              {{ item.priority }}
              <small class="muted">{{ tr('(1 highest, 9 lowest)', '（1 最高，9 最低）') }}</small>
            </dd>
          </div>
        </dl>
        <a v-if="item.url" :href="item.url" target="_blank" rel="noopener noreferrer">{{
          item.url
        }}</a>
        <details
          v-if="
            item.recurrence.length ||
            item.excluded.length ||
            item.added.length ||
            item.alarms.length ||
            item.parents.length
          "
          class="dav-details"
        >
          <summary>{{ tr('Recurrence, reminders and references', '重复、提醒与关联') }}</summary>
          <dl>
            <div v-if="item.recurrence.length">
              <dt>{{ tr('Recurrence rule', '重复规则') }}</dt>
              <dd>
                <div v-for="rule in item.recurrence" :key="rule">{{ rule }}</div>
              </dd>
            </div>
            <div v-if="item.excluded.length">
              <dt>{{ tr('Excluded dates', '排除日期') }}</dt>
              <dd>
                <div v-for="value in item.excluded" :key="value">{{ value }}</div>
              </dd>
            </div>
            <div v-if="item.added.length">
              <dt>{{ tr('Additional dates', '补充日期') }}</dt>
              <dd>
                <div v-for="value in item.added" :key="value">{{ value }}</div>
              </dd>
            </div>
            <div v-if="item.alarms.length">
              <dt>{{ tr('Reminders', '提醒') }}</dt>
              <dd>
                <div v-for="value in item.alarms" :key="value">{{ value }}</div>
              </dd>
            </div>
            <div v-if="item.parents.length">
              <dt>{{ tr('Related task UID', '关联任务 UID') }}</dt>
              <dd>
                <div v-for="value in item.parents" :key="value">{{ value }}</div>
              </dd>
            </div>
          </dl>
        </details>
      </section>
    </template>

    <template v-else-if="solvedContent.kind === 'contact'">
      <header class="contact-header">
        <img
          v-if="solvedContent.photo"
          :src="solvedContent.photo"
          :alt="tr('Contact photo', '联系人照片')"
          width="80"
          height="80"
        />
        <div class="dav-heading">
          <h2>{{ solvedContent.title || tr('Unnamed contact', '未命名联系人') }}</h2>
          <p class="dav-meta">{{ kind(solvedContent) }}</p>
        </div>
      </header>
      <dl>
        <div v-for="field in solvedContent.fields" :key="field.name">
          <dt>{{ label(field.name) }}</dt>
          <dd>
            <div v-for="(value, index) in field.values" :key="index">
              <a
                v-if="field.name === 'url' && safeHttpUrl(value.value)"
                :href="safeHttpUrl(value.value)!"
                target="_blank"
                rel="noopener noreferrer"
                >{{ value.value }}</a
              >
              <span v-else class="description">{{ value.value }}</span>
              <small v-if="value.label" class="muted"> · {{ value.label }}</small>
            </div>
          </dd>
        </div>
      </dl>
      <a
        v-if="solvedContent.photoLink"
        :href="solvedContent.photoLink"
        target="_blank"
        rel="noopener noreferrer"
        >{{ tr('Open remote contact photo', '打开外部联系人照片') }}</a
      >
    </template>

    <template v-else-if="solvedContent.kind === 'collection'">
      <header class="dav-heading">
        <h2>{{ solvedContent.title }}</h2>
        <p class="dav-meta">
          <span>{{ kind(solvedContent) }}</span>
          <span>{{ solvedContent.members.length }} {{ tr('items', '项内容') }}</span>
        </p>
      </header>
      <p v-if="solvedContent.description" class="description">{{ solvedContent.description }}</p>
      <ul v-if="solvedContent.members.length" class="members" role="list">
        <li v-for="member in solvedContent.members" :key="member.id">
          <button
            type="button"
            class="dav-row"
            @click="getInfoBaseRouter().push({ name: 'solved-content', block: member.id })"
          >
            <span>{{ member.title || tr('Untitled item', '未命名内容') }}</span>
            <span class="dav-row-arrow" aria-hidden="true">→</span>
          </button>
        </li>
      </ul>
    </template>

    <section v-if="solvedContent.links?.length" class="linked-content">
      <h3>{{ tr('Related content', '关联内容') }}</h3>
      <ul class="members" role="list">
        <li v-for="(link, index) in solvedContent.links" :key="index">
          <button
            type="button"
            class="dav-row"
            @click="getInfoBaseRouter().push({ name: 'solved-content', block: link.id })"
          >
            <span>
              <strong>{{ label(link.name) }}</strong>
              <span v-if="link.label || link.value" class="dav-link-value">
                {{ [link.label, link.value].filter(Boolean).join(' · ') }}
              </span>
            </span>
            <span class="dav-row-arrow" aria-hidden="true">→</span>
          </button>
        </li>
      </ul>
    </section>

    <details class="dav-details">
      <summary>{{ tr('View DAV data', '查看 DAV 数据') }}</summary>
      <pre>{{ solvedContent.text }}</pre>
    </details>
  </article>
</template>

<style scoped>
.dav-content {
  display: grid;
  gap: var(--sys-space-md);
  min-width: 0;
  width: min(100%, 48rem);
  margin-inline: auto;
  color: var(--sys-color-text-base);
  overflow-wrap: anywhere;
  container-type: inline-size;
}

.dav-heading,
.calendar-item,
.linked-content {
  display: grid;
  gap: var(--sys-space-xs);
  min-width: 0;
}

.calendar-item {
  gap: var(--sys-space-md);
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

.dav-meta {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sys-space-xs) var(--sys-space-md);
}

.dav-meta,
.muted,
dt,
.dav-row-arrow,
.dav-link-value {
  color: var(--sys-color-text-subtle);
  font-size: var(--sys-font-body-sm-font-size, 0.875rem);
}

.dav-status {
  color: var(--sys-color-text-base);
  font-weight: 600;
}

.calendar-item > dl:not(:empty) {
  border-inline-start: 2px solid var(--sys-color-border-strong);
  padding-inline-start: var(--sys-space-md);
  font-variant-numeric: tabular-nums;
}

.dav-notice {
  border-inline-start: 2px solid var(--sys-color-border-strong);
  padding: var(--sys-space-sm) var(--sys-space-md);
  background: var(--sys-color-surface-subtle);
}

.calendar-item + .calendar-item,
.linked-content,
.dav-details {
  padding-top: var(--sys-space-md);
  border-top: 1px solid var(--sys-color-border-subtle);
}

dl {
  display: grid;
  gap: var(--sys-space-sm);
  margin: 0;
}

dl > div {
  display: grid;
  gap: var(--sys-space-xs);
}

dd {
  margin: 0;
}

.description {
  max-width: 70ch;
  white-space: pre-wrap;
  line-height: 1.65;
}

.contact-header {
  display: flex;
  align-items: center;
  gap: var(--sys-space-md);
}

.contact-header img {
  flex: 0 0 auto;
  width: 64px;
  height: 64px;
  object-fit: contain;
}

a {
  justify-self: start;
  color: inherit;
  text-underline-offset: 0.2em;
}

summary {
  width: fit-content;
  padding-block: var(--sys-space-xs);
  cursor: pointer;
}

details > :is(dl, pre) {
  margin-top: var(--sys-space-sm);
}

pre {
  margin-bottom: 0;
  padding: var(--sys-space-sm);
  background: var(--sys-color-surface-subtle);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font-size: var(--sys-font-body-sm-font-size, 0.875rem);
}

.members {
  list-style: none;
  padding: 0;
  margin: 0;
}

.members li + li {
  border-top: 1px solid var(--sys-color-border-subtle);
}

.dav-row {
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

.dav-row:hover {
  background: var(--sys-color-surface-subtle);
}

.dav-link-value {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

:is(a, button, summary):focus-visible {
  outline: 2px solid var(--sys-color-border-strong);
  outline-offset: 2px;
}

@container (min-width: 32rem) {
  dl > div {
    grid-template-columns: minmax(0, 10rem) minmax(0, 1fr);
    gap: var(--sys-space-md);
  }
}
</style>
