import { remote } from '../remote'
import pkg from './package.json'

export default remote('extension.caldav', __dirname, pkg)
