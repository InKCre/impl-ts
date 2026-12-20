import { createRouter, createWebHistory } from 'vue-router'
import type { Router, RouteLocationNormalizedLoaded, RouteRecordRaw } from 'vue-router'
import type { InkRouter } from '@inkcre/ui-web'
import type { InfoBaseRoute, InfoBaseRouter, InfoBaseSceneAddress } from '@inkcre/core'
import { computed } from 'vue'

type InfoView = 'list' | 'graph'
type InfoPage = InfoBaseRoute['name']

declare module 'vue-router' {
  interface RouteMeta {
    info?: { view: InfoView; page: InfoPage }
    title?: string
    titleKey?: string
  }
}

const pageNames = {
  overview: 'Overview',
  block: 'Block',
  relation: 'Relation',
  'solved-content': 'SolvedContent',
} satisfies Record<InfoPage, string>

export function infoRouteName(view: InfoView, page: InfoPage): string {
  return `InfoBase${view === 'list' ? 'List' : 'Graph'}${pageNames[page]}`
}

function infoRoutes(view: InfoView): RouteRecordRaw[] {
  const base = `/info-base/${view}`
  const graph = view === 'graph'
  const component = graph
    ? () => import('@/views/info-base/graph/graph.vue')
    : () => import('@/views/info-base/list/list.vue')

  function route(page: InfoPage, path: string): RouteRecordRaw {
    const title = graph
      ? { titleKey: 'navigation.graph' }
      : page === 'overview'
        ? { titleKey: 'sidePanel.home' }
        : { title: 'Info Base' }
    return {
      path,
      name: infoRouteName(view, page),
      component,
      meta: { ...title, info: { view, page } },
    }
  }

  return [
    route('overview', graph ? base : '/'),
    route('solved-content', `${base}/blocks/:block/content`),
    route('block', `${base}/blocks/:block`),
    route('relation', `${base}/relations/:relation`),
  ]
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    ...infoRoutes('list'),
    ...infoRoutes('graph'),
    { path: '/info-base/list', redirect: '/' },
    {
      path: '/sources',
      name: 'Sources',
      component: () => import('@/views/sources/sources.vue'),
      meta: { titleKey: 'sidePanel.sources' },
    },
    {
      path: '/jobs/:id',
      name: 'Job',
      component: () => import('@/views/jobs/job/job.vue'),
      meta: { titleKey: 'job.title' },
    },
    {
      path: '/sources/:id',
      name: 'Source',
      // A draft or confirmation must never move to a different source.
      props: ({ params }) => ({ key: params.id, sourceId: Number(params.id) }),
      component: () => import('@/views/sources/source/source.vue'),
      meta: { titleKey: 'sidePanel.sources' },
    },
    {
      path: '/extensions',
      name: 'Extensions',
      component: () => import('@/views/extensions/extensions.vue'),
      meta: { titleKey: 'sidePanel.extensions' },
    },
    {
      path: '/peers',
      name: 'Peers',
      component: () => import('@/views/peers/peers.vue'),
      meta: { titleKey: 'sidePanel.peers' },
    },
    {
      path: '/observability',
      name: 'Observability',
      component: () => import('@/views/observability/observability.vue'),
      meta: { titleKey: 'sidePanel.observability' },
    },
    {
      path: '/settings',
      name: 'Settings',
      component: () => import('@/views/settings/settings.vue'),
      meta: { titleKey: 'sidePanel.settings' },
    },
  ],
})

export default router

export function createInkRouterAdapter(
  router: Router,
  route: RouteLocationNormalizedLoaded
): InkRouter {
  return {
    currentPath: computed(() => route.path),
    currentName: computed(
      () => route.meta.title ?? (typeof route.name === 'string' ? route.name : null)
    ),
  }
}

function parseBlockRef(value: unknown): number | null {
  const block = typeof value === 'string' && value !== '' ? Number(value) : Number.NaN
  return Number.isSafeInteger(block) ? block : null
}

function parseSceneAddress(query: RouteLocationNormalizedLoaded['query']): InfoBaseSceneAddress {
  const pathFrom = parseBlockRef(query.path_from)
  const pathTo = parseBlockRef(query.path_to)
  if (pathFrom !== null && pathTo !== null) return { path_from: pathFrom, path_to: pathTo }
  const focalRelation = parseBlockRef(query.focal_relation)
  if (focalRelation !== null) return { focal_relation: focalRelation }
  const focalBlock = parseBlockRef(query.focal_block)
  if (focalBlock !== null) return { focal_block: focalBlock }
  const q = typeof query.q === 'string' ? query.q.trim() : ''
  return q ? { q } : {}
}

function sceneQuery(route: InfoBaseRoute): Record<string, string> {
  if (route.path_from !== undefined && route.path_to !== undefined) {
    return { path_from: String(route.path_from), path_to: String(route.path_to) }
  }
  if (route.focal_relation !== undefined) {
    return { focal_relation: String(route.focal_relation) }
  }
  if (route.focal_block !== undefined) return { focal_block: String(route.focal_block) }
  if (route.q !== undefined) return { q: route.q }
  return {}
}

export function createInfoBaseRouterAdapter(router: Router): InfoBaseRouter {
  return {
    current: computed<InfoBaseRoute | null>(() => {
      const { meta, params, query } = router.currentRoute.value
      if (!meta.info) return null
      const { page: name } = meta.info
      const scene = parseSceneAddress(query)
      if (name === 'overview') return { name, ...scene }
      if (name === 'relation') {
        const relation = parseBlockRef(params.relation)
        return relation === null ? null : { name, relation, ...scene }
      }
      const block = parseBlockRef(params.block)
      return block === null ? null : { name, block, ...scene }
    }),
    async push(route) {
      const current = router.currentRoute.value
      const name = infoRouteName(current.meta.info?.view ?? 'list', route.name)
      const requested = sceneQuery(route)
      const query = Object.keys(requested).length ? requested : current.query
      const params =
        route.name === 'overview'
          ? {}
          : route.name === 'relation'
            ? { relation: String(route.relation) }
            : { block: String(route.block) }
      await router.push({ name, params, query })
    },
    back() {
      router.back()
    },
  }
}
