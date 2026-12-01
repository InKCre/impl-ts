import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  inspectNativeModuleFederation,
  listSnapshotFiles,
  prepareBody,
  verifyPublicModuleFederation,
} from '../verify-native-extension-distribution.mjs'

export async function publishGitHubFixture({ workspace, directory, origin, token, provenance }) {
  const nativeModule = {
    packagePath: join(workspace, 'extensions/github/package.json'),
    corePackagePath: join(workspace, 'packages/core/package.json'),
    artifactDirectory: join(workspace, 'extensions/github/dist/web'),
  }
  const release = await inspectNativeModuleFederation(nativeModule)
  assert.equal(release.name, 'inkcre/github')
  await listSnapshotFiles(nativeModule.artifactDirectory)
  const releases = `${origin}/v2/extensions/${release.name}/distributions/module_federation/releases`
  const exact = `${releases}/${release.version}`
  const existing = await fetch(exact, { redirect: 'error', signal: AbortSignal.timeout(45_000) })
  assert.equal(existing.status, 404, 'the disposable Registry must start without the fixture')

  const archive = join(directory, 'snapshot.zip')
  execFileSync('zip', ['-q', '-r', archive, '.'], { cwd: nativeModule.artifactDirectory })
  const snapshot = new Blob([await readFile(archive)], { type: 'application/zip' })
  const upload = new FormData()
  upload.append('content', snapshot, 'snapshot.zip')

  async function post(url, body, contentType) {
    const headers = new Headers({ Authorization: `Bearer ${token}` })
    if (contentType) headers.set('Content-Type', contentType)
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(45_000),
    })
    assert.ok(response.ok, `${new URL(url).pathname}: ${response.status} ${await response.text()}`)
  }

  await post(releases, JSON.stringify(prepareBody(release, provenance)), 'application/json')
  await post(`${exact}/module-federation`, upload)
  await post(`${exact}/publish`)
  await verifyPublicModuleFederation({ ...nativeModule, registryUrl: origin })
}
