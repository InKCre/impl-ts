import { remote } from '../remote'
import pkg from './package.json'

export default remote('extension.memos', __dirname, pkg)
