<script setup lang="ts">
import { computed } from 'vue'
import type { MailFact } from '../../schema'
import type { SolvedContentRendererProps } from '@inkcre/core'

const props = defineProps<SolvedContentRendererProps<MailFact> & { preview?: boolean }>()
const title = computed(() => {
  const fact = props.solvedContent
  return ('address' in fact ? fact.address : fact.name) || 'Mail record'
})
const details = computed(() =>
  Object.entries(props.solvedContent).filter(
    ([key, value]) =>
      !['address', 'name', 'description'].includes(key) &&
      value !== null &&
      value !== '' &&
      (!Array.isArray(value) || value.length > 0)
  )
)
</script>

<template>
  <article :class="preview ? 'mail-fact-preview' : 'mail-fact'">
    <strong>{{ title }}</strong>
    <p v-if="'description' in solvedContent && solvedContent.description">
      {{ solvedContent.description }}
    </p>
    <dl v-if="!preview && details.length">
      <template v-for="[name, value] in details" :key="name">
        <dt>{{ name.replace(/_/g, ' ') }}</dt>
        <dd>{{ Array.isArray(value) ? value.join(', ') : value }}</dd>
      </template>
    </dl>
  </article>
</template>

<style scoped lang="scss">
.mail-fact,
.mail-fact-preview {
  display: grid;
  gap: sys-var(space, sm);
  min-width: 0;
  overflow-wrap: anywhere;
  color: sys-var(color, text, base);
  strong {
    @include apply-font(label-lg);
  }
  p {
    margin: 0;
    @include apply-font(body-md);
    color: sys-var(color, text, subtle);
  }
  dl {
    display: grid;
    grid-template-columns: fit-content(35%) minmax(0, 1fr);
    gap: sys-var(space, sm) sys-var(space, md);
    margin: 0;
  }
  dt {
    @include apply-font(body-sm);
    text-transform: capitalize;
    color: sys-var(color, text, subtle);
  }
  dd {
    margin: 0;
    @include apply-font(body-md);
  }
}
.mail-fact-preview {
  strong,
  p {
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    overflow: hidden;
  }
  p {
    -webkit-line-clamp: 3;
    @include apply-font(body-sm);
  }
}
</style>
