import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  CapabilityDelegationUnavailable,
  getInfoBaseRouter,
  GraphNavigationRetrievalManager,
  presentLexicalMatches,
  type GraphDirection,
  type GraphModel,
} from '@inkcre/core'

import { useLexicalRecall } from '@/queries/recall'
import { blockNodes, relationEdge, type BlockNode, type RelationEdge } from './graph-model'
import type { LayoutAlgorithm } from './graph-layouts'

const SCALE_LIMITS = { compact: 8, standard: 20, broad: 50 }
export const graphChoices = {
  scale: Object.keys(SCALE_LIMITS),
  direction: ['both', 'in', 'out'] satisfies GraphDirection[],
  expansion: ['smooth', 'incremental'],
  layout: ['radial', 'force', 'hierarchical'] satisfies LayoutAlgorithm[],
} as const

export const sceneMessages = {
  empty: ['emptyTitle', 'emptyHint'],
  missing: ['missingTitle', 'emptyHint'],
  'not-found': ['notFoundTitle', 'notFoundHint'],
  limit: ['limitTitle', 'limitHint'],
  error: ['errorTitle', 'genericHint'],
  unavailable: ['errorTitle', 'delegationUnavailableHint'],
} as const

type SceneStatus = 'loading' | 'ready' | keyof typeof sceneMessages

type SceneAddress = SceneQuery | { type: 'random' }
type SceneQuery =
  | { type: 'recall'; query: string }
  | { type: 'path'; from: number; to: number }
  | Focus

type Focus = { type: 'relation'; relation: number } | { type: 'block'; block: number }
type Layout = (merge?: { ids: Set<string>; focus: number | null }) => void

function preference<T extends string>(key: string, values: readonly T[], fallback: T) {
  const saved = localStorage.getItem(key)
  const value = shallowRef(values.find((option) => option === saved) ?? fallback)
  watch(value, (selected) => localStorage.setItem(key, selected))
  return value
}

export function useGraphScene(layout: Layout) {
  const { t } = useI18n()
  const infoBaseRouter = getInfoBaseRouter()
  const currentRoute = infoBaseRouter.current

  const nodes = shallowRef<BlockNode[]>([])
  const edges = shallowRef<RelationEdge[]>([])
  const status = ref<SceneStatus>('loading')
  const scale = ref<keyof typeof SCALE_LIMITS>('standard')
  const direction = ref<GraphDirection>('both')
  const expansionMode = preference('inkcre.graph.expansionMode', graphChoices.expansion, 'smooth')
  const layoutAlgorithm = preference('inkcre.graph.layout', graphChoices.layout, 'radial')
  const focusing = ref<number | null>(null)
  const pendingCamera = ref(false)
  const skipLayout = ref(false)
  const selectedBlock = ref<number | null>(null)

  const positionCache = new Map<string, { x: number; y: number }>()
  const draggedNodes = new Set<string>()

  const epoch = ref(0)

  const sceneAddress = computed<SceneAddress | null>(() => {
    const route = currentRoute.value
    if (!route) return null
    if (route.path_from !== undefined && route.path_to !== undefined) {
      return { type: 'path', from: route.path_from, to: route.path_to }
    }
    if (route.focal_relation !== undefined) {
      return { type: 'relation', relation: route.focal_relation }
    }
    if (route.focal_block !== undefined) {
      return { type: 'block', block: route.focal_block }
    }
    if (route.q) return { type: 'recall', query: route.q }
    if (route.name === 'relation') return { type: 'relation', relation: route.relation }
    if (route.name === 'block' || route.name === 'solved-content') {
      return { type: 'block', block: route.block }
    }
    return { type: 'random' }
  })

  const focalBlock = computed(() => {
    const address = sceneAddress.value
    return address?.type === 'block' ? address.block : null
  })
  const focalRelation = computed(() => {
    const address = sceneAddress.value
    return address?.type === 'relation' ? address.relation : null
  })

  const sceneDescription = computed(() => {
    const address = sceneAddress.value
    if (address?.type === 'block') return t('infoBase.graph.scene.block', { block: address.block })
    if (address?.type === 'relation')
      return t('infoBase.graph.scene.relation', { relation: address.relation })
    if (address?.type === 'path')
      return t('infoBase.graph.scene.path', { from: address.from, to: address.to })
    if (address?.type === 'recall')
      return t('infoBase.graph.scene.recall', { query: address.query })
    return t('infoBase.graph.scene.default')
  })

  const recall = useLexicalRecall(
    () => (sceneAddress.value?.type === 'recall' ? sceneAddress.value.query : ''),
    async (result) => {
      const groups =
        'groups' in result ? result.groups : await presentLexicalMatches(result.matches)
      return groups.map((group) => group.block)
    }
  )

  function applyPresentation(): void {
    const focal = focalBlock.value
    const active = new Set<number>()
    if (focal !== null) active.add(focal)
    edges.value = edges.value.map((edge) => {
      const { relation } = edge.data
      const selected = relation.id === focalRelation.value
      const muted =
        direction.value !== 'both' &&
        !selected &&
        focal !== null &&
        (direction.value === 'out' ? relation.from_ : relation.to_) !== focal
      if (!muted) {
        active.add(relation.from_)
        active.add(relation.to_)
      }
      return { ...edge, data: { ...edge.data, focal: selected, muted } }
    })
    nodes.value = nodes.value.map((node) => ({
      ...node,
      data: {
        ...node.data,
        focal: node.data.block.id === focal,
        muted: direction.value !== 'both' && !active.has(node.data.block.id),
      },
    }))
  }

  function setGraph(graph: GraphModel): void {
    const current = epoch.value
    focusing.value = null
    nodes.value = blockNodes(graph.blocks, graph.relations, positionCache)
    edges.value = graph.relations.map(relationEdge)
    applyPresentation()
    setTimeout(() => {
      if (current === epoch.value) layout()
    }, 100)
  }

  function mergeGraph(graph: GraphModel, target: Focus): void {
    const current = epoch.value
    const blockIds = new Set(nodes.value.map((node) => node.data.block.id))
    const relationIds = new Set(edges.value.map((edge) => edge.data.relation.id))
    const blocks = graph.blocks.filter((block) => !blockIds.has(block.id))
    const relations = graph.relations.filter((relation) => !relationIds.has(relation.id))
    const focus = target.type === 'block' ? target.block : null

    if (blocks.length || relations.length) {
      const block = focus ?? focalBlock.value
      const relation = target.type === 'relation' ? target.relation : focalRelation.value
      nodes.value = [...nodes.value, ...blockNodes(blocks, graph.relations)].map((node) => ({
        ...node,
        data: { ...node.data, focal: node.data.block.id === block },
      }))
      edges.value = [...edges.value, ...relations.map(relationEdge)].map((edge) => ({
        ...edge,
        data: { ...edge.data, focal: edge.data.relation.id === relation },
      }))
      skipLayout.value = true
    } else {
      applyPresentation()
      if (focus === null) return
    }
    setTimeout(() => {
      if (current !== epoch.value) return
      layout({ ids: new Set(blocks.map((block) => String(block.id))), focus })
      setTimeout(() => {
        skipLayout.value = false
      }, 200)
    }, 100)
  }

  onUnmounted(() => {
    epoch.value++
  })

  function neighborhood(address: Focus) {
    return address.type === 'block'
      ? GraphNavigationRetrievalManager.getBlockNeighborhood(address.block, {
          direction: 'both',
          limit: SCALE_LIMITS[scale.value],
        })
      : GraphNavigationRetrievalManager.getRelationNeighborhood(address.relation)
  }

  async function readScene(
    address: SceneQuery
  ): Promise<GraphModel | 'not-found' | 'limit' | 'missing' | 'loading'> {
    if (address.type === 'recall') {
      const state = recall.state.value
      if (state.status === 'error') throw state.error
      return state.status === 'success' ? { blocks: state.items, relations: [] } : 'loading'
    }
    if (address.type === 'path') {
      const result = await GraphNavigationRetrievalManager.findPath(address.from, address.to)
      if (result.status === 'found') return result.graph
      return result.status === 'not_found' ? 'not-found' : 'limit'
    }
    const result = await neighborhood(address)
    return result ? result.graph : 'missing'
  }

  function clearScene(reason: keyof typeof sceneMessages | 'loading'): void {
    nodes.value = []
    edges.value = []
    status.value = reason
  }

  async function loadScene(): Promise<void> {
    const current = ++epoch.value
    skipLayout.value = false
    if (!nodes.value.length) status.value = 'loading'
    pendingCamera.value = true
    try {
      const address = sceneAddress.value
      if (!address) return

      if (address.type === 'random') {
        const block = await GraphNavigationRetrievalManager.getRandomBlock()
        if (current !== epoch.value) return
        if (!block) return clearScene('empty')
        await infoBaseRouter.push({ name: 'overview', focal_block: block.id })
        return
      }

      const graph = await readScene(address)
      if (current !== epoch.value) return
      if (typeof graph === 'string') return clearScene(graph)
      setGraph(graph)
      status.value = graph.blocks.length ? 'ready' : 'empty'
    } catch (cause) {
      if (current !== epoch.value) return
      console.error('[InfoBase] Failed to load Graph scene.', cause)
      clearScene(cause instanceof CapabilityDelegationUnavailable ? 'unavailable' : 'error')
    }
  }

  watch(
    () =>
      sceneAddress.value?.type === 'recall'
        ? recall.state.value
        : JSON.stringify([sceneAddress.value, scale.value]),
    () => {
      if (
        sceneAddress.value?.type !== 'recall' &&
        expansionMode.value === 'incremental' &&
        status.value === 'ready'
      )
        return
      void loadScene()
    },
    { immediate: true }
  )

  function refresh(): void {
    if (sceneAddress.value?.type === 'recall') void recall.refetch()
    else void loadScene()
  }

  async function focus(address: Focus): Promise<void> {
    const target =
      address.type === 'block'
        ? { focal_block: address.block }
        : { focal_relation: address.relation }
    focusing.value = target.focal_block ?? null
    if (address.type === 'block') selectedBlock.value = address.block
    if (expansionMode.value === 'incremental') {
      const current = epoch.value
      try {
        const result = await neighborhood(address)
        if (current !== epoch.value || !result) return
        mergeGraph(result.graph, address)
      } catch (cause) {
        console.error('[InfoBase] Failed to expand Graph scene.', cause)
        return
      } finally {
        focusing.value = null
      }
    }
    void infoBaseRouter.push({ name: 'overview', ...target })
  }

  return {
    nodes,
    edges,
    status,
    focusing,
    scale,
    direction,
    expansionMode,
    layoutAlgorithm,
    pendingCamera,
    skipLayout,
    selectedBlock,
    positionCache,
    draggedNodes,
    epoch,
    currentRoute,
    sceneAddress,
    focalBlock,
    focalRelation,
    sceneDescription,
    applyPresentation,
    refresh,
    focus,
  }
}
