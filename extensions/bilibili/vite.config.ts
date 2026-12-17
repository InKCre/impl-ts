import { remote } from '../remote'
import pkg from './package.json'

export default remote('extension.bilibili', __dirname, pkg)
