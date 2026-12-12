import { checkBrowserSources, checkBrowserBuild } from './browser-runtime-contract.mjs'
import { exists } from './contract-files.mjs'

const errors = []
checkBrowserSources(errors)
if (!(await exists('apps/web/dist/index.html'))) {
  errors.push('missing web release output: apps/web/dist/index.html')
}
if (await exists('apps/web/dist/_worker.js')) {
  errors.push('unexpected runtime output: apps/web/dist/_worker.js')
}
await checkBrowserBuild('apps/web/dist', 'web release', errors)

if (errors.length > 0) {
  for (const error of errors) {
    console.error(`[ERROR] ${error}`)
  }
  process.exitCode = 1
} else {
  console.log('[OK] web release is a static, environment-neutral Pages artifact')
}
