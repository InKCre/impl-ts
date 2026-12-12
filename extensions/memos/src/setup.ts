import {
  ExtensionModel,
  ExtensionParticipationModel,
  configStore,
  ExtensionRegistryOriginResolver,
  type InstalledExtension,
  type ExtensionParticipation,
  type Peer,
} from '@inkcre/core'
import * as core from '@inkcre/core'
import {
  getExtensionDocumentation,
  listAdvertisedExtensionManagementPeers,
} from '@inkcre/extension-runtime-web'
import { pythonPeers, selectPythonRelease } from '@inkcre/ext-dev-utils/python-setup'

export const extensionName = 'inkcre/memos'
export const tokenPattern = /^memos_pat_[0-9A-Za-z]{32}$/

export function personalAccessToken(extension: InstalledExtension): string | null {
  const token = extension.config.personal_access_token
  return typeof token === 'string' && tokenPattern.test(token) ? token : null
}

export function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return `memos_pat_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

export async function readSetup(): Promise<{ extension: ExtensionModel; peers: Peer[] }> {
  const [extension, peers] = await Promise.all([
    ExtensionModel.get(extensionName),
    listAdvertisedExtensionManagementPeers(),
  ])
  if (!extension) throw new Error('Memos is not installed.')
  return { extension, peers: await pythonPeers(peers, extensionName) }
}

function memosRegistry() {
  return new ExtensionRegistryOriginResolver(
    () => configStore.peerConfig.extension_registry_url
  ).resolve()
}

export async function ensureMemosParticipation(peerId: string): Promise<void> {
  if (await ExtensionParticipationModel.get(peerId, extensionName)) return
  await selectPythonRelease(
    peerId,
    extensionName,
    memosRegistry,
    'Memos has no published Python distribution.'
  )
}

export async function readHelpUrl(
  selection: Pick<ExtensionParticipation, 'source_repository' | 'version'>
): Promise<string | null> {
  if (selection.source_repository) {
    const release = await core.getGitHubExtensionRelease(
      selection.source_repository,
      extensionName,
      'module_federation',
      selection.version
    )
    return core.getGitHubExtensionDocumentation(release)
  }
  const documentation = await getExtensionDocumentation(
    await memosRegistry(),
    extensionName,
    selection.version,
    'module_federation'
  )
  const entry = documentation?.find((link) => link.scope === 'module-federation')
  if (!entry) return null
  const url = new URL(entry.entry_url)
  url.hash = 'prepare-your-client-connection'
  return url.href
}
