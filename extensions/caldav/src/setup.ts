import {
  ExtensionModel,
  ExtensionRegistryOriginResolver,
  DBAPIClient,
  type ExtensionRuntimeStatus,
  type Peer,
} from '@inkcre/core'
import {
  listAdvertisedExtensionManagementPeers,
  manageExtensionOnPeer,
} from '@inkcre/extension-runtime-web'
import {
  ConnectionError,
  readPeerConnection,
  readPythonCandidate,
  selectPythonRelease,
  type PythonCandidate,
} from '@inkcre/ext-dev-utils/python-setup'
import { configuredRegistry, generatePassword, runtimeState, savedPassword } from './setup-state'

export const extensionName = 'inkcre/caldav'

export async function readCandidates(): Promise<{
  candidates: PythonCandidate[]
  unavailable: number
}> {
  const peers = await listAdvertisedExtensionManagementPeers()
  const results = await Promise.allSettled(
    peers.map((peer) => readPythonCandidate(peer, extensionName))
  )
  return {
    candidates: results.flatMap((result) =>
      result.status === 'fulfilled' && result.value ? [result.value] : []
    ),
    unavailable: results.filter((result) => result.status === 'rejected').length,
  }
}

export async function readConnection(peerId: string) {
  const { server_url, username } = await readPeerConnection('caldav.connection.v1', peerId)
  if (username !== 'inkcre') throw new ConnectionError(502)
  return { server_url, username }
}

async function caldavRegistry(peer: Peer): Promise<string> {
  const override = peer.config.extension_registry_url
  let deployment = null
  if (override == null || override === '') {
    const result = await new DBAPIClient<'configs'>('configs')
      .from()
      .select('schema,value')
      .eq('key', 'extension.registry')
      .maybeSingle()
    if (result.error) throw new Error('Unable to read deployment Registry configuration.')
    deployment = result.data
  }
  const configured = configuredRegistry(override, deployment)
  return new ExtensionRegistryOriginResolver(() => configured).resolve()
}

export async function prepareConnection(peer: Peer): Promise<ExtensionRuntimeStatus> {
  const candidate = await readPythonCandidate(peer, extensionName)
  if (!candidate) throw new Error('Python is not supported.')
  let { status } = candidate
  const initial = runtimeState(status)
  if (initial === 'failed') throw new Error('Recover the failed Peer operation before continuing.')
  if (status && initial === 'waiting') return status
  if (!status?.version) {
    status = await selectPythonRelease(
      peer.id,
      extensionName,
      () => caldavRegistry(peer),
      'No published Python release.'
    )
    if (['failed', 'waiting'].includes(runtimeState(status))) return status
  }
  if (status.distribution !== 'python') throw new Error('The selected distribution is not Python.')
  const extension = await ExtensionModel.get(extensionName)
  if (!extension) throw new Error('CalDAV is not installed.')
  if (!savedPassword(extension)) {
    const password = generatePassword()
    status = await manageExtensionOnPeer(peer.id, {
      action: 'patch_config',
      extension: extensionName,
      patch: { password },
    })
    const saved = await ExtensionModel.get(extensionName)
    if (!saved || savedPassword(saved) !== password)
      throw new Error('Password save could not be confirmed.')
    if (['failed', 'waiting'].includes(runtimeState(status))) return status
  }
  return runtimeState(status) === 'ready'
    ? status
    : manageExtensionOnPeer(peer.id, { action: 'enable', extension: extensionName })
}
