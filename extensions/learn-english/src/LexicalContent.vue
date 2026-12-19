<script setup lang="ts">
import { ref, watch } from 'vue'
import { getInfoBaseRouter, type SolvedContentRendererProps } from '@inkcre/core'
import { InkButton, InkLoading } from '@inkcre/ui-web'
import LexicalPartsOfSpeech from './LexicalPartsOfSpeech.vue'
import { useText } from './locale'
import { loadLexicalRelations, type RelationGroup } from './relations'
import type { LexicalItem } from './schema'

const props = defineProps<SolvedContentRendererProps<LexicalItem>>()
const tr = useText()
const router = getInfoBaseRouter()
const groups = ref<RelationGroup[]>([])
const loading = ref(false)
const failed = ref(false)
const retry = ref(0)

watch(
  [() => props.resolver, retry],
  async ([resolver, attempt], _, onCleanup) => {
    let active = true
    onCleanup(() => {
      active = false
    })
    loading.value = true
    failed.value = false
    try {
      const related = await loadLexicalRelations(resolver, attempt > 0)
      if (active) groups.value = related
    } catch {
      if (active) failed.value = true
    } finally {
      if (active) loading.value = false
    }
  },
  { immediate: true }
)

function sectionName(group: RelationGroup): string {
  switch (group.role) {
    case 'synonyms':
      return tr('Synonyms', '近义词')
    case 'antonyms':
      return tr('Antonyms', '反义词')
    case 'etymology':
      return tr('Etymology', '词源')
    case 'deliberate practice':
      return tr('Practice', '练习')
    case 'translation': {
      const language = group.language ?? ''
      let name = language
      try {
        name = new Intl.DisplayNames(tr('en', 'zh'), { type: 'language' }).of(language) ?? language
      } catch {
        // A source can use a language name instead of a language code.
      }
      return tr('Translation · ', '译文 · ') + name
    }
  }
}
</script>

<template>
  <article class="lexical-content">
    <header>
      <h2 lang="en" dir="auto">{{ solvedContent.text }}</h2>
      <LexicalPartsOfSpeech :parts="solvedContent.pos" />
    </header>

    <InkLoading
      v-if="loading && !groups.length"
      :label="tr('Loading related entries', '正在读取相关条目')"
    />
    <section v-for="group in groups" :key="group.language || group.role">
      <h3>{{ sectionName(group) }}</h3>
      <ul>
        <li v-for="target in group.targets" :key="target.id">
          <button
            type="button"
            dir="auto"
            @click="router.push({ name: 'solved-content', block: target.id })"
          >
            {{ target.text || tr('Open entry', '打开条目') + ' #' + target.id }}
          </button>
        </li>
      </ul>
    </section>

    <div v-if="failed" class="load-error">
      <p role="status">{{ tr('Could not load related entries.', '无法读取相关条目。') }}</p>
      <InkButton size="sm" :text="tr('Retry', '重试')" :is-loading="loading" @click="retry++" />
    </div>
  </article>
</template>

<style scoped>
.lexical-content {
  display: grid;
  gap: var(--sys-space-lg);
  min-width: 0;
  max-width: 70ch;
  color: var(--sys-color-text-base);
  overflow-wrap: anywhere;
}
header,
section {
  display: grid;
  gap: var(--sys-space-sm);
}
h2,
h3,
p,
ul {
  margin: 0;
}
h2 {
  font-size: var(--sys-font-title-lg-font-size);
  line-height: var(--sys-font-title-lg-line-height);
}
h3 {
  font-size: var(--sys-font-title-md-font-size);
}
section ul {
  list-style: none;
  padding-inline-start: 0;
  border-top: 1px solid var(--sys-color-border-base);
}
li {
  border-bottom: 1px solid var(--sys-color-border-base);
}
li button {
  appearance: none;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  line-height: 1.5;
  cursor: pointer;
  text-align: start;
  padding: var(--sys-space-xs) 0;
  width: 100%;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
li button:hover,
li button:focus-visible {
  text-decoration: underline;
}
.load-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sys-space-sm);
  color: var(--sys-color-text-subtle);
}
</style>
