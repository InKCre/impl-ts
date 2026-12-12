import { remote } from '../remote'
import pkg from './package.json'

export default remote('extension.github', __dirname, pkg)
