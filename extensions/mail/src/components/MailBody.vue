<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { Block } from '@inkcre/core'
import { InkButton } from '@inkcre/ui-web'
import { HTML_BODIES, NEWSLETTER_HTML, NEWSLETTER_TEXT } from '../newsletter'
import { isolateMailHtml } from '../mailHtml'
import type { SolvedEmail } from '../schema'
import NewsletterReader from './NewsletterReader.vue'

const props = defineProps<{
  block: Block
  content: string
  embedded?: SolvedEmail['embedded']
}>()
const newsletter = computed(() => [NEWSLETTER_HTML, NEWSLETTER_TEXT].includes(props.block.resolver))
const original = ref(false)
watch(
  () => props.block.id,
  () => {
    original.value = false
  }
)
// Only inline bodies contain text. A stored block's content is a storage pointer.
const showOriginal = computed(() => original.value && props.block.storage === null)
const content = computed(() => (showOriginal.value ? props.block.content : props.content))
const html = computed(() => {
  if (!HTML_BODIES.has(props.block.resolver)) return ''
  const cidUrls = new Map<string, string>()
  for (const item of props.embedded ?? []) {
    if (item.body.id !== props.block.id) continue
    const child = item.mimePart.solvedContent.content?.solvedContent
    if (
      child &&
      typeof child === 'object' &&
      'objectUrl' in child &&
      typeof child.objectUrl === 'string'
    )
      cidUrls.set(item.reference.toLowerCase(), child.objectUrl)
  }
  return isolateMailHtml(content.value, cidUrls, newsletter.value && !showOriginal.value)
})
</script>

<template>
  <section class="mail-body">
    <InkButton v-if="newsletter" class="mail-body__original" @click="original = !original">
      {{ showOriginal ? '阅读视图' : '查看原文' }}
    </InkButton>
    <p v-if="original && !showOriginal" role="alert">邮件正文不是文本</p>
    <NewsletterReader
      v-if="newsletter && HTML_BODIES.has(block.resolver) && !showOriginal"
      :key="block.id"
      :block="block"
      :html="html"
    />
    <iframe
      v-else-if="HTML_BODIES.has(block.resolver)"
      class="content-email__html"
      title="Email HTML body"
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      :srcdoc="html"
    />
    <pre v-else class="content-email__text">{{ content }}</pre>
  </section>
</template>

<style scoped lang="scss">
.mail-body {
  display: grid;
  gap: sys-var(space, sm);
  min-width: 0;
}
.mail-body__original {
  justify-self: start;
}
iframe {
  width: 100%;
  min-height: 60vh;
  border: 0;
  background: #fff;
}
pre {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  font: inherit;
}
</style>
