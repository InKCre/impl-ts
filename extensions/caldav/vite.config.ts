import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { federation } from '@module-federation/vite'
import { build, remote } from '../remote'
import pkg from './package.json'

export default defineConfig({
  base: './',
  build,

  plugins: [vue(), federation(remote('extension.caldav', __dirname, pkg))],
})
