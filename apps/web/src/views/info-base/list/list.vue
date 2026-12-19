<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import {
  InkButton,
  InkDropdown,
  InkForm,
  InkInput,
  InkLoading,
  InkPlaceholder,
  InkSkeleton,
} from '@inkcre/ui-web'
import {
  CapabilityDelegationUnavailable,
  getInfoBaseRouter,
  SemanticRetrievalManager,
  ResolverCache,
  Resolver,
  UnknownResolverError,
  type SemanticRetrievalResult,
  LexicalRetrievalManager,
  presentRecallGroups,
  type CompactLexicalRecallResult,
  type LexicalRecallMatch,
  type RecallGroup,
} from '@inkcre/core'

import router from '@/router'
import { extensionHostConnectionReady, extensionHostRestoreState } from '@/core'
import BlockInspectorPopup from '@/components/info-base/BlockInspectorPopup/BlockInspectorPopup.vue'
import SolvedContentPopup from '@/components/info-base/SolvedContentPopup/SolvedContentPopup.vue'
import RelationInspectorPopup from '@/components/info-base/RelationInspectorPopup/RelationInspectorPopup.vue'
import InfoBaseViewTabs from '@/components/info-base/InfoBaseViewTabs.vue'
import WebReaderNotices from '@/components/info-base/WebReaderNotices.vue'
import { readerExtensionName } from '@/components/info-base/web-reader-install'
import PreviewRenderer from '@/components/info-base/PreviewRenderer/PreviewRenderer.vue'
import LexicalIndexMaintenance from './LexicalIndexMaintenance.vue'

const { t } = useI18n()
const route = useRoute()
const infoBaseRouter = getInfoBaseRouter()

const input = ref('')
const mode = ref<string | number>('lexical')
const modeOptions = computed(() =>
  ['lexical', 'semantic'].map((value) => ({
    value,
    label: t(`infoBase.list.modes.${value}`),
  }))
)
type SemanticMatch = SemanticRetrievalResult['matches'][number]
type SemanticBlockMatch = Extract<SemanticMatch, { type: 'block' }>
interface SemanticPreview {
  match: SemanticMatch
  previewStatus?: 'loading' | 'missing-reader' | 'error'
  resolver?: Resolver
  solvedContent?: unknown
}
const semanticMatches = shallowRef<SemanticPreview[]>([])
const restoring = computed(
  () =>
    extensionHostConnectionReady.value &&
    ['idle', 'restoring'].includes(extensionHostRestoreState.value)
)
const missingReaders = computed(() =>
  restoring.value
    ? []
    : semanticMatches.value.flatMap(({ match, previewStatus }) =>
        match.type === 'block' && previewStatus === 'missing-reader' ? [match.entity.resolver] : []
      )
)
const status = ref<'idle' | 'loading' | 'success' | 'error'>('idle')
const matches = shallowRef<RecallGroup<LexicalRecallMatch>[]>([])
const error = shallowRef<Error | null>(null)
const delegationUnavailable = computed(() => error.value instanceof CapabilityDelegationUnavailable)
let generation = 0
let pendingRecall: CompactLexicalRecallResult | undefined

const currentInfoBaseRoute = computed(() => infoBaseRouter.current.value)
const routeQuery = computed(() => {
  const value = route.query.q
  return typeof value === 'string' ? value.trim() : ''
})
const routeMode = computed(() => (route.query.mode === 'semantic' ? 'semantic' : 'lexical'))

async function loadSemanticPreview(
  match: SemanticBlockMatch,
  index: number,
  current: number
): Promise<void> {
  function update(preview: Omit<SemanticPreview, 'match'>): void {
    if (current !== generation) return
    semanticMatches.value = semanticMatches.value.map((item, position) =>
      position === index ? { match, ...preview } : item
    )
  }

  try {
    const resolver = await ResolverCache.getResolver(match.entity)
    const solvedContent = await resolver.getSolvedContent({ materializeMissing: false })
    update({ resolver, solvedContent })
  } catch (cause) {
    const missingReader =
      cause instanceof UnknownResolverError && cause.resolverId === match.entity.resolver
    if (!missingReader) console.warn('Semantic result preview unavailable', cause)
    update({ previewStatus: missingReader ? 'missing-reader' : 'error' })
  }
}

watchEffect(() => {
  semanticMatches.value.forEach((item, index) => {
    if (
      item.match.type !== 'block' ||
      item.previewStatus !== 'missing-reader' ||
      !Resolver.findClass(item.match.entity.resolver)
    )
      return
    semanticMatches.value = semanticMatches.value.map((entry, position) =>
      position === index ? { match: item.match, previewStatus: 'loading' } : entry
    )
    void loadSemanticPreview(item.match, index, generation)
  })
})

async function retrieve(query: string, restored?: CompactLexicalRecallResult): Promise<void> {
  pendingRecall = undefined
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
      semanticMatches.value = result.matches.map((match) => ({
        match,
        previewStatus: match.type === 'block' ? 'loading' : undefined,
      }))
      status.value = 'success'
      await Promise.all(
        result.matches.map((match, index) =>
          match.type === 'block' ? loadSemanticPreview(match, index, current) : undefined
        )
      )
      return
    }
    const result =
      restored ?? (await LexicalRetrievalManager.retrieveCompactRecall({ query, limit: 20 }))
    if (current !== generation) return
    if (['idle', 'restoring'].includes(extensionHostRestoreState.value)) pendingRecall = result
    const presented = await presentRecallGroups(result)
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

watch(extensionHostRestoreState, (state) => {
  if (!['restored', 'failed'].includes(state) || !routeQuery.value) return
  if (pendingRecall) void retrieve(routeQuery.value, pendingRecall)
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

function inspect(block: number): void {
  void infoBaseRouter.push({ name: 'block', block })
}

function openResult(group: RecallGroup<LexicalRecallMatch>): void {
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
  <main class="info-base-list-view">
    <div
      v-if="route.params.block || route.params.relation"
      class="info-base-list-view__view-switch"
    >
      <InfoBaseViewTabs />
    </div>
    <header class="info-base-list-view__hero">
      <h1>{{ t('infoBase.list.title') }}</h1>
      <InkForm @submit="search">
        <InkInput
          v-model="input"
          native-type="search"
          :label="t('infoBase.list.searchLabel')"
          :placeholder="t('infoBase.list.searchPlaceholder')"
          autocomplete="off"
        />
        <InkDropdown v-model="mode" :label="t('infoBase.list.mode')" :options="modeOptions" />
        <InkButton
          :text="t('infoBase.list.search')"
          theme="primary"
          native-type="submit"
          :is-loading="status === 'loading'"
          :disabled="status === 'loading'"
        />
      </InkForm>
      <LexicalIndexMaintenance />
    </header>

    <section class="info-base-list-view__results" aria-live="polite">
      <WebReaderNotices
        v-if="currentInfoBaseRoute?.name !== 'solved-content'"
        :resolvers="missingReaders"
      />
      <div
        v-if="status === 'loading'"
        class="info-base-list-view__skeletons"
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
      <InkPlaceholder
        v-else-if="status === 'error'"
        state="error"
        :title="t(delegationUnavailable ? 'infoBase.list.unavailable' : 'infoBase.list.error')"
        :description="error?.message"
      >
        <template #actions>
          <InkButton :text="t('infoBase.list.retry')" theme="subtle" @click="refresh" />
        </template>
      </InkPlaceholder>
      <InkPlaceholder
        v-else-if="status === 'success' && matches.length === 0 && semanticMatches.length === 0"
        :title="t('infoBase.list.empty', { query: routeQuery })"
        :description="routeMode === 'lexical' ? t('infoBase.lexicalIndex.emptyHint') : undefined"
      />
      <ol v-else-if="matches.length" class="info-base-list-view__matches">
        <li v-for="match in matches" :key="match.block.id">
          <button type="button" class="info-base-list-view__match" @click="openResult(match)">
            <span class="info-base-list-view__match-heading">
              <strong>{{ match.label }}</strong>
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
              <InkButton theme="subtle" size="sm" @click="inspect(evidence.block.id)">
                #{{ evidence.block.id }} · {{ t(`infoBase.list.evidence.${evidence.evidence}`) }}
              </InkButton>
              <p>{{ evidence.excerpt }}</p>
              <code>{{ evidence.block.resolver }}</code>
              <span> · {{ formatRank(evidence.rank) }}</span>
            </div>
          </details>
        </li>
      </ol>
      <ol v-else-if="semanticMatches.length" class="info-base-list-view__matches">
        <li v-for="item in semanticMatches" :key="`${item.match.type}:${item.match.entity.id}`">
          <button
            type="button"
            class="info-base-list-view__match"
            @click="openSemantic(item.match)"
          >
            <PreviewRenderer
              v-if="item.resolver"
              :resolver="item.resolver"
              :solved-content="item.solvedContent"
            />
            <span v-else-if="item.match.type === 'relation'" class="info-base-list-view__excerpt">
              #{{ item.match.entity.from_ }} → {{ item.match.entity.content.slice(0, 280) }} → #{{
                item.match.entity.to_
              }}
            </span>
            <InkLoading
              v-else-if="
                item.previewStatus === 'loading' ||
                (item.previewStatus === 'missing-reader' && restoring)
              "
              :label="t('common.loading')"
            />
            <span v-else-if="item.previewStatus === 'missing-reader'">{{
              readerExtensionName(item.match.entity.resolver) ?? item.match.entity.resolver
            }}</span>
            <span v-else>{{ t('infoBase.list.noPreview') }}</span>
            <span class="info-base-list-view__evidence">
              <span>{{ item.match.type }}:{{ item.match.entity.id }}</span>
              <span>{{ t('infoBase.list.score') }} · {{ formatRank(item.match.score) }}</span>
            </span>
          </button>
        </li>
      </ol>
    </section>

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
