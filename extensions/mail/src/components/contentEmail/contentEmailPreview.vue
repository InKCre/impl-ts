<script setup lang="ts">
import { computed } from 'vue'
import type { SolvedContentRendererProps } from '@inkcre/core'

import type { EmailResolver } from '../../resolver'
import type { SolvedEmail } from '../../schema'
import { readingBodies, HTML_BODIES, htmlText } from '../../newsletter'
import { useMailLabels } from '../labels'

const tr = useMailLabels()
const props = defineProps<SolvedContentRendererProps<SolvedEmail, EmailResolver>>()
const sender = computed(() => {
  const participant =
    props.solvedContent.participants.find((item) => item.relation.role === 'from') ??
    props.solvedContent.participants.find((item) => item.relation.role === 'sender')
  return participant?.relation.display_name || participant?.address.solvedContent.address || null
})
const attachments = computed(() =>
  props.solvedContent.mimeParts.filter((part) => part.relation.role === 'attachment')
)
const body = computed(() => {
  const body = readingBodies(props.solvedContent.bodies)[0]
  if (!body) return null
  const text = HTML_BODIES.has(body.block.resolver)
    ? htmlText(body.solvedContent, false)
    : body.solvedContent
  const plain = text.replace(/\s+/g, ' ').trim()
  return plain.length > 180 ? `${plain.slice(0, 180)}…` : plain
})
</script>

<template>
  <article class="email-preview">
    <strong>{{ solvedContent.root.subject || tr('(no subject)', '无主题') }}</strong>
    <div class="email-preview__byline">
      <span v-if="sender">{{ sender }}</span>
      <time
        v-if="solvedContent.root.authored_at"
        :datetime="solvedContent.root.authored_at.toISOString()"
        >{{ solvedContent.root.authored_at.toLocaleDateString() }}</time
      >
      <span v-if="attachments.length"
        >{{ tr('Attachments', '附件') }} · {{ attachments.length }}</span
      >
    </div>
    <p v-if="body">{{ body }}</p>
    <p v-else-if="attachments.length">{{ attachments[0]?.solvedContent.root.filename }}</p>
  </article>
</template>

<style scoped lang="scss">
.email-preview {
  display: grid;
  gap: sys-var(space, xs);
  min-width: 0;
  max-width: 360px;

  overflow-wrap: anywhere;

  strong {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
    @include apply-font(label-lg);
  }

  &__byline {
    display: flex;
    flex-wrap: wrap;
    gap: sys-var(space, xs) sys-var(space, sm);
    color: sys-var(color, text, subtle);
    @include apply-font(label-md);
  }

  p {
    margin: 0;
    color: var(--sys-color-text-subtle);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    @include apply-font(body-sm);
    overflow-wrap: anywhere;
  }
}
</style>
