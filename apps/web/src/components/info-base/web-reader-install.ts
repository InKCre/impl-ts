import {
  configStore,
  DEFAULT_EXTENSION_REGISTRY_ORIGIN,
  ExtensionParticipationModel,
  getGitHubExtensionRelease,
  listGitHubExtensionReleases,
  normalizeExtensionSourceRepository,
  Resolver,
  type ExtensionRuntimeStatus,
} from '@inkcre/core'
import {
  asError,
  HostSdkCompatibilityError,
  RegistryReleaseError,
  sortPublishedReleases,
} from '@inkcre/extension-runtime-web'
import { gt, gte, prerelease } from 'semver'
import {
  extensionHostConnectionReady,
  getExtensionHost,
  getExtensionRegistry,
  getExtensionRegistryOrigin,
  isCompatibleWithCurrentWebSdk,
} from '@/core'

const webDistribution = 'module_federation'
const firstPartyReleaseRepository = 'https://github.com/InKCre/impl-ts'
type Host = ReturnType<typeof getExtensionHost>
type Selection = Pick<ExtensionRuntimeStatus, 'version' | 'distribution' | 'source_repository'>
type Source = { repository: string | null; label: string }
type Release = Source & { version: string }
type ReaderAction = {
  kind: 'enable' | 'install' | 'upgrade' | 'retry'
  release: Release
}

export interface ReaderOffer {
  name: string
  status: ExtensionRuntimeStatus
  action?: ReaderAction
  lookupError?: string
}

export function readerExtensionName(resolver: string): string | undefined {
  const match =
    /^extensions\.([a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?)\.[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.v[1-9][0-9]*$/.exec(
      resolver
    )
  return match ? `inkcre/${match[1]!.replace(/_/g, '-')}` : undefined
}

export function currentReaderConnection() {
  const host = getExtensionHost()
  const {
    INKCRE_PEER_ID: peerId,
    INKCRE_PGREST_URL: url,
    INKCRE_JWT_SECRET: secret,
  } = configStore.metaConfig
  const owns = () => {
    const config = configStore.metaConfig
    return (
      extensionHostConnectionReady.value &&
      host === getExtensionHost() &&
      peerId === config.INKCRE_PEER_ID &&
      url === config.INKCRE_PGREST_URL &&
      secret === config.INKCRE_JWT_SECRET
    )
  }
  return { host, peerId, owns }
}

type Connection = ReturnType<typeof currentReaderConnection>

// Share in-flight metadata requests across previews. The next lookup sees current Peer intent.
const participationRequests = new WeakMap<
  Host,
  Promise<Awaited<ReturnType<typeof ExtensionParticipationModel.list>>>
>()
const repositoryRequests = new Map<string, ReturnType<typeof listGitHubExtensionReleases>>()
const offers = new WeakMap<Host, Map<string, Promise<ReaderOffer>>>()
const commands = new WeakMap<Host, Map<string, Promise<void>>>()

function lookupInFlight<K, V>(
  pending: {
    get(key: K): Promise<V> | undefined
    set(key: K, value: Promise<V>): unknown
    delete(key: K): boolean
  },
  key: K,
  read: () => Promise<V>
): Promise<V> {
  const previous = pending.get(key)
  if (previous) return previous
  const request = read()
  pending.set(key, request)
  void request
    .finally(() => {
      pending.delete(key)
    })
    .catch(() => {})
  return request
}

function keyedRequests<V>(requests: WeakMap<Host, Map<string, Promise<V>>>, host: Host) {
  let pending = requests.get(host)
  if (!pending) {
    pending = new Map()
    requests.set(host, pending)
  }
  return pending
}

function missingRelease(cause: unknown): boolean {
  return (
    (cause instanceof RegistryReleaseError && cause.status === 404) ||
    (cause instanceof Error && cause.message === 'GitHub request failed with HTTP 404.')
  )
}

async function sourceFor(repository: string | null): Promise<Source> {
  return repository
    ? { repository, label: normalizeExtensionSourceRepository(repository) }
    : { repository: null, label: await getExtensionRegistryOrigin() }
}

async function compatibleRelease(
  name: string,
  repository: string | null,
  version: string,
  requirePublished: boolean
): Promise<boolean> {
  try {
    if (repository) {
      const release = await getGitHubExtensionRelease(repository, name, webDistribution, version)
      return isCompatibleWithCurrentWebSdk(release)
    }
    await getExtensionRegistry().get(name, version, requirePublished)
    return true
  } catch (cause) {
    if (missingRelease(cause) || cause instanceof HostSdkCompatibilityError) return false
    throw cause
  }
}

async function latestRelease(
  name: string,
  repository: string | null,
  acceptsVersion: (version: string) => boolean
): Promise<Release | undefined> {
  const suitable = (version: string) => prerelease(version) === null && acceptsVersion(version)
  try {
    if (repository) {
      const release = (
        await lookupInFlight(repositoryRequests, repository, () =>
          listGitHubExtensionReleases(repository)
        )
      ).find(
        (release) =>
          release.name === name &&
          release.distribution === webDistribution &&
          suitable(release.version) &&
          isCompatibleWithCurrentWebSdk(release)
      )
      return release ? { ...(await sourceFor(repository)), version: release.version } : undefined
    }

    const catalog = await getExtensionRegistry().getExtension(name, webDistribution)
    for (const { version } of sortPublishedReleases(catalog.releases ?? [])) {
      if (!suitable(version)) continue
      if (await compatibleRelease(name, null, version, true))
        return { ...(await sourceFor(null)), version }
    }
  } catch (cause) {
    if (!missingRelease(cause)) throw cause
  }
}

async function discoverReader(name: string, connection: Connection): Promise<ReaderOffer> {
  const { host, peerId } = connection
  const status = await host.getStatus(name, peerId)
  const offer: ReaderOffer = { name, status }
  const selectedRepository = status.source_repository ?? null
  const errors: unknown[] = []
  const configuredRegistry = await getExtensionRegistryOrigin()
    .then((origin) => origin !== DEFAULT_EXTENSION_REGISTRY_ORIGIN)
    .catch((cause: unknown) => {
      errors.push(cause)
      return false
    })
  if (
    status.version &&
    !status.running &&
    (selectedRepository !== null || configuredRegistry) &&
    (status.distribution === webDistribution ||
      (status.distribution === null &&
        (await compatibleRelease(name, selectedRepository, status.version, false))))
  ) {
    return {
      ...offer,
      action: {
        kind: status.enabled ? 'retry' : 'enable',
        release: { ...(await sourceFor(selectedRepository)), version: status.version },
      },
    }
  }

  const currentVersion = status.distribution === webDistribution ? status.version : null
  const acceptsVersion = (version: string) =>
    currentVersion === null ||
    (status.running ? gt(version, currentVersion) : gte(version, currentVersion))
  const tried = new Set<string | null>()
  async function lookUp(repository: string | null): Promise<Release | undefined> {
    if (tried.has(repository) || (repository === null && !configuredRegistry)) return
    tried.add(repository)
    try {
      return await latestRelease(name, repository, acceptsVersion)
    } catch (cause) {
      errors.push(cause)
    }
  }

  let release = status.version ? await lookUp(selectedRepository) : undefined
  if (!release) {
    const installed = await lookupInFlight(participationRequests, host, () =>
      ExtensionParticipationModel.list()
    ).catch((cause: unknown) => {
      errors.push(cause)
      return []
    })
    for (const row of installed) {
      if (row.name !== name || (!row.source_repository && row.distribution !== webDistribution))
        continue
      release = await lookUp(row.source_repository ?? null)
      if (release) break
    }
  }
  release ??= await lookUp(null)
  release ??= await lookUp(firstPartyReleaseRepository)

  if (!release) {
    const cause = errors[0]
    if (cause !== undefined) offer.lookupError = asError(cause).message
    return offer
  }
  return { ...offer, action: { kind: status.running ? 'upgrade' : 'install', release } }
}

export function findWebReader(name: string, connection: Connection): Promise<ReaderOffer> {
  return lookupInFlight(keyedRequests(offers, connection.host), name, () =>
    discoverReader(name, connection)
  )
}

function sameSelection(left: Selection, right: Selection): boolean {
  return (
    left.version === right.version &&
    left.distribution === right.distribution &&
    (left.source_repository ?? null) === (right.source_repository ?? null)
  )
}

export async function applyWebReader(
  resolver: string,
  offer: ReaderOffer,
  connection: Connection
): Promise<boolean> {
  const { host, peerId, owns } = connection
  const { name, action } = offer
  if (!action || !owns()) return false
  await lookupInFlight(keyedRequests(commands, host), name, async () => {
    if (Resolver.findClass(resolver)) return
    const current = await host.getStatus(name, peerId)
    if (
      !owns() ||
      !sameSelection(current, offer.status) ||
      current.running !== offer.status.running ||
      current.enabled !== offer.status.enabled
    )
      return
    if (action.release.repository === null) {
      const registry = await getExtensionRegistryOrigin()
      if (!owns() || registry !== action.release.label) return
    }
    if (action.kind === 'upgrade') await host.disable(name, peerId)
    if (action.kind === 'upgrade' || action.kind === 'install') {
      try {
        if (!owns()) return
        await host.install(
          { name, version: action.release.version, sourceRepository: action.release.repository },
          peerId
        )
      } catch (cause) {
        if (action.kind === 'upgrade' && owns()) {
          try {
            const observed = await host.getStatus(name, peerId)
            if (owns() && sameSelection(current, observed) && !observed.enabled)
              await host.enable(name, peerId)
          } catch (recovery) {
            throw new Error([cause, recovery].map((error) => asError(error).message).join(' · '))
          }
        }
        throw cause
      }
    }
    if (owns()) await host.enable(name, peerId)
  })
  return owns() && Boolean(Resolver.findClass(resolver))
}
