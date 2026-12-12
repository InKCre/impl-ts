import * as core from '@inkcre/core'
import {
  manageExtensionOnPeer,
  readExtensionPeerStatus,
  RegistryReleaseReader,
  sortPublishedReleases,
} from '@inkcre/extension-runtime-web'
import corePackage from '../../core/package.json'

export interface PythonCandidate {
  peer: core.Peer
  status: core.ExtensionRuntimeStatus | null
}

export async function readPythonCandidate(
  peer: core.Peer,
  extension: string
): Promise<PythonCandidate | null> {
  const current = await readExtensionPeerStatus(peer.id, extension)
  if (!current.supported_distributions.includes('python')) return null
  return { peer, status: current.extensions.find((row) => row.name === extension) ?? null }
}

export async function pythonPeers(peers: core.Peer[], extension: string): Promise<core.Peer[]> {
  const candidates = await Promise.all(peers.map((peer) => readPythonCandidate(peer, extension)))
  return candidates.filter((candidate) => candidate !== null).map(({ peer }) => peer)
}

async function registryVersion(extension: string, registryOrigin: string, missing: string) {
  const reader = new RegistryReleaseReader({
    registryOrigin,
    hostSdk: { name: '@inkcre/core', version: corePackage.version },
  })
  const catalog = await reader.getExtension(extension, 'python')
  const latest = sortPublishedReleases(catalog.releases ?? [])[0]
  if (!latest) throw new Error(missing)
  return latest.version
}

export async function selectPythonRelease(
  peerId: string,
  extension: string,
  registry: () => Promise<string>,
  missing: string
): Promise<core.ExtensionRuntimeStatus> {
  const github = await core.getGitHubPythonSetupRelease?.(
    extension,
    core.configStore.metaConfig.INKCRE_PEER_ID
  )
  const release = github
    ? { version: github.version, source_repository: github.repository }
    : { version: await registryVersion(extension, await registry(), missing) }
  return manageExtensionOnPeer(peerId, {
    action: 'select',
    extension,
    distribution: 'python',
    ...release,
  })
}

export class ConnectionError extends Error {
  constructor(readonly status: number) {
    super(`Peer connection returned HTTP ${status}.`)
  }
}

export async function readPeerConnection(capability: string, peerId: string) {
  const { status, body } = core.PeerProtocolResponseSchema.parse(
    await core.PeerManager.delegate(capability, {}, peerId)
  )
  if (status !== 200) throw new ConnectionError(status)
  if (
    !body ||
    typeof body !== 'object' ||
    Array.isArray(body) ||
    typeof body.server_url !== 'string'
  )
    throw new ConnectionError(502)
  const url = new URL(body.server_url)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new ConnectionError(502)
  return { server_url: url.href, username: body.username }
}
