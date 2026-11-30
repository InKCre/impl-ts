<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { InkButton, InkSkeleton } from '@inkcre/ui-web'
import {
  CapabilityDelegationUnavailable,
  getInfoBaseRouter,
  LexicalRetrievalManager,
  SemanticRetrievalManager,
  ResolverCache,
  type Resolver,
  type SemanticRetrievalResult,
  presentLexicalMatches,
  type RecallGroup,
  type LexicalRetrievalMatch,
} from '@inkcre/core'

import router from '@/router'
import { extensionHostRestoreState } from '@/core'
import BlockInspectorPopup from '@/components/info-base/BlockInspectorPopup/BlockInspectorPopup.vue'
import SolvedContentPopup from '@/components/info-base/SolvedContentPopup/SolvedContentPopup.vue'
import RelationInspectorPopup from '@/components/info-base/RelationInspectorPopup/RelationInspectorPopup.vue'
import InfoBaseViewTabs from '@/components/info-base/InfoBaseViewTabs.vue'
import PreviewRenderer from '@/components/info-base/PreviewRenderer/PreviewRenderer.vue'

const { t } = useI18n()
const route = useRoute()
const infoBaseRouter = getInfoBaseRouter()

const input = ref('')
const modes = ['lexical', 'semantic'] as const
const mode = ref<(typeof modes)[number]>('lexical')
type SemanticMatch = SemanticRetrievalResult['matches'][number]
const semanticMatches = shallowRef<
  {
    match: SemanticMatch
    resolver?: Resolver
    solvedContent?: unknown
  }[]
>([])
const status = ref<'idle' | 'loading' | 'success' | 'error'>('idle')
const matches = shallowRef<RecallGroup[]>([])
const error = shallowRef<Error | null>(null)
const delegationUnavailable = computed(() => error.value instanceof CapabilityDelegationUnavailable)
let generation = 0

const currentInfoBaseRoute = computed(() => infoBaseRouter.current.value)
const routeQuery = computed(() => {
  const value = route.query.q
  return typeof value === 'string' ? value.trim() : ''
})
const routeMode = computed(() => (route.query.mode === 'semantic' ? 'semantic' : 'lexical'))
const indexLink = computed(() => ({
  name: 'LexicalIndex',
  query: {
    q: input.value.trim() || undefined,
    mode: mode.value === 'semantic' ? 'semantic' : undefined,
  },
}))
const resultCount = computed(() => matches.value.length + semanticMatches.value.length)

async function retrieve(query: string): Promise<void> {
  const current = ++generation
  matches.value = []
  semanticMatches.value = []
  error.value = null
  if (!query) {
    status.value = 'idle'
    return
  }
  status.value = 'loading'
  try {
    if (routeMode.value === 'semantic') {
      const result = await SemanticRetrievalManager.retrieve({ query })
      if (current !== generation) return
      semanticMatches.value = result.matches.map((match) => ({ match }))
      status.value = 'success'
      // Preview failures must not hide a ranked entity or prevent opening it.
      await Promise.all(
        result.matches.map(async (match, index) => {
          if (match.type !== 'block') return
          try {
            const resolver = await ResolverCache.getResolver(match.entity)
            const solvedContent = await resolver.getSolvedContent({ materializeMissing: false })
            if (current !== generation) return
            semanticMatches.value = semanticMatches.value.map((item, position) =>
              position === index ? { match, resolver, solvedContent } : item
            )
          } catch (cause) {
            console.warn('Semantic result preview unavailable', cause)
          }
        })
      )
      return
    }
    const result = await LexicalRetrievalManager.retrieve({ query, limit: 20 })
    const presented = await presentLexicalMatches(result.matches)
    if (current !== generation) return
    matches.value = presented
    status.value = 'success'
  } catch (cause) {
    if (current !== generation) return
    error.value = cause instanceof Error ? cause : new Error(String(cause))
    status.value = 'error'
  }
}

watch(
  [routeQuery, routeMode],
  ([query, selected]) => {
    input.value = query
    mode.value = selected
    void retrieve(query)
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  generation++
})

// A direct URL can retrieve before its extension Resolvers finish registering.
watch(extensionHostRestoreState, (state) => {
  if (['restored', 'failed'].includes(state) && routeQuery.value) void retrieve(routeQuery.value)
})

function search(): void {
  const query = input.value.trim()
  const selected = mode.value === 'semantic' ? 'semantic' : 'lexical'
  if (query === routeQuery.value && selected === routeMode.value) {
    void retrieve(query)
    return
  }
  void router.push({
    name: 'InfoBaseListOverview',
    query: { q: query || undefined, mode: selected === 'semantic' ? selected : undefined },
  })
}

function openSemantic(match: SemanticMatch): void {
  if (match.type === 'relation')
    void infoBaseRouter.push({ name: 'relation', relation: match.entity.id })
  else void infoBaseRouter.push({ name: 'block', block: match.entity.id })
}

function inspect(match: LexicalRetrievalMatch): void {
  void infoBaseRouter.push({ name: 'block', block: match.block.id })
}

function openResult(group: RecallGroup): void {
  void infoBaseRouter.push({
    name: group.readable ? 'solved-content' : 'block',
    block: group.block.id,
  })
}

function formatRank(rank: number): string {
  return rank.toFixed(3).replace(/\.?0+$/, '')
}

function refresh(): void {
  void retrieve(routeQuery.value)
}
</script>

<template>
  <main class="task-flow info-base-list-view">
    <div class="task-flow__container info-base-list-view__body">
      <div
        v-if="route.params.block || route.params.relation"
        class="info-base-list-view__view-switch"
      >
        <InfoBaseViewTabs />
      </div>
      <header class="info-base-list-view__hero">
        <h1 class="task-flow__title">{{ t('infoBase.list.title') }}</h1>
        <p class="task-flow__lead">{{ t('infoBase.list.lead') }}</p>

        <form class="search-form" @submit.prevent="search">
          <div class="search-form__field">
            <span class="i-mdi-magnify" aria-hidden="true" />
            <input
              v-model="input"
              type="search"
              :aria-label="t('infoBase.list.searchLabel')"
              :placeholder="t('infoBase.list.searchPlaceholder')"
              autocomplete="off"
            />
            <button
              class="flow-button flow-button--primary"
              type="submit"
              :disabled="status === 'loading'"
            >
              {{ t('infoBase.list.search') }}
            </button>
          </div>
          <div class="search-form__controls">
            <fieldset class="search-modes">
              <legend class="flow-sr-only">{{ t('infoBase.list.mode') }}</legend>
              <label v-for="option in modes" :key="option">
                <input
                  v-model="mode"
                  class="flow-sr-only"
                  name="info-base-search-mode"
                  type="radio"
                  :value="option"
                />
                <span>{{ t(`infoBase.list.modes.${option}`) }}</span>
              </label>
            </fieldset>
            <RouterLink class="flow-link search-form__index" :to="indexLink">
              <span class="i-mdi-database-outline" aria-hidden="true" />
              {{ t('infoBase.lexicalIndex.title') }}
              <span class="i-mdi-arrow-right" aria-hidden="true" />
            </RouterLink>
          </div>
        </form>
      </header>

      <section v-if="status !== 'idle'" class="info-base-list-view__results" aria-live="polite">
        <div
          v-if="status === 'loading'"
          class="info-base-list-view__skeletons"
          role="status"
          :aria-label="t('common.loading')"
        >
          <div
            v-for="index in 3"
            :key="index"
            class="info-base-list-view__skeleton"
            aria-hidden="true"
          >
            <InkSkeleton style="width: 40%" /><InkSkeleton style="width: 80%" />
          </div>
        </div>
        <div v-else-if="status === 'error'" class="flow-message flow-message--error" role="alert">
          <h2>
            {{ t(delegationUnavailable ? 'infoBase.list.unavailable' : 'infoBase.list.error') }}
          </h2>
          <p v-if="error?.message">{{ error.message }}</p>
          <button class="flow-button" type="button" @click="refresh">
            {{ t('infoBase.list.retry') }}
          </button>
        </div>
        <div v-else-if="resultCount === 0" class="flow-message">
          <h2>{{ t('infoBase.list.empty', { query: routeQuery }) }}</h2>
          <p v-if="routeMode === 'lexical'">{{ t('infoBase.lexicalIndex.emptyHint') }}</p>
          <RouterLink v-if="routeMode === 'lexical'" class="flow-link" :to="indexLink">
            {{ t('infoBase.lexicalIndex.title') }}
            <span class="i-mdi-arrow-right" aria-hidden="true" />
          </RouterLink>
        </div>
        <template v-else>
          <header class="info-base-list-view__results-header">
            <h2>{{ t('infoBase.list.results') }}</h2>
            <span>{{ t('infoBase.list.resultCount', resultCount) }}</span>
          </header>
          <ol v-if="matches.length" class="info-base-list-view__matches">
            <li v-for="match in matches" :key="match.block.id">
              <button type="button" class="info-base-list-view__match" @click="openResult(match)">
                <span class="info-base-list-view__match-heading">
                  <strong>{{ match.label }}</strong>
                  <span class="i-mdi-arrow-top-right" aria-hidden="true" />
                </span>
                <span v-if="match.description" class="info-base-list-view__evidence">{{
                  match.description
                }}</span>
                <span class="info-base-list-view__excerpt">{{ match.excerpt }}</span>
                <span class="info-base-list-view__evidence">
                  <span>{{ t(`infoBase.list.evidence.${match.matches[0]!.evidence}`) }}</span>
                </span>
              </button>
              <details class="info-base-list-view__match-details">
                <summary>{{ t('common.details') }}</summary>
                <div v-for="evidence in match.matches" :key="evidence.block.id">
                  <InkButton theme="subtle" size="sm" @click="inspect(evidence)">
                    #{{ evidence.block.id }} ·
                    {{ t(`infoBase.list.evidence.${evidence.evidence}`) }}
                  </InkButton>
                  <p>{{ evidence.excerpt }}</p>
                  <code>{{ evidence.block.resolver }}</code>
                  <span> · {{ formatRank(evidence.rank) }}</span>
                </div>
              </details>
            </li>
          </ol>
          <ol v-else class="info-base-list-view__matches">
            <li v-for="item in semanticMatches" :key="`${item.match.type}:${item.match.entity.id}`">
              <button
                type="button"
                class="info-base-list-view__match"
                @click="openSemantic(item.match)"
              >
                <span class="info-base-list-view__match-heading">
                  <strong>{{ item.match.type }}:{{ item.match.entity.id }}</strong>
                  <span class="i-mdi-arrow-top-right" aria-hidden="true" />
                </span>
                <PreviewRenderer
                  v-if="item.resolver"
                  :resolver="item.resolver"
                  :solved-content="item.solvedContent"
                />
                <span
                  v-else-if="item.match.type === 'relation'"
                  class="info-base-list-view__excerpt"
                >
                  #{{ item.match.entity.from_ }} → {{ item.match.entity.content.slice(0, 280) }} →
                  #{{ item.match.entity.to_ }}
                </span>
                <span v-else>{{ t('infoBase.list.noPreview') }}</span>
                <span class="info-base-list-view__evidence"
                  >{{ t('infoBase.list.score') }} · {{ formatRank(item.match.score) }}</span
                >
              </button>
            </li>
          </ol>
        </template>
      </section>
    </div>

    <BlockInspectorPopup
      v-if="currentInfoBaseRoute?.name === 'block'"
      :block="currentInfoBaseRoute.block"
    />
    <SolvedContentPopup
      v-else-if="currentInfoBaseRoute?.name === 'solved-content'"
      :block="currentInfoBaseRoute.block"
    />
    <RelationInspectorPopup
      v-else-if="currentInfoBaseRoute?.name === 'relation'"
      :relation="currentInfoBaseRoute.relation"
    />
  </main>
</template>

<style lang="scss" scoped src="./list.scss" />
