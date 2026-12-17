import { readFileSync } from 'node:fs'
import { remote } from '../remote'
import pkg from './package.json'

export default remote('extension.localFiles', __dirname, pkg, {
  name: 'local-files-license',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'LICENSE',
      source: readFileSync(new URL('./LICENSE', import.meta.url), 'utf8'),
    })
    this.emitFile({
      type: 'asset',
      fileName: 'THIRD_PARTY_NOTICES.txt',
      source: readFileSync(new URL('../../THIRD_PARTY_NOTICES.txt', import.meta.url), 'utf8'),
    })
  },
})
