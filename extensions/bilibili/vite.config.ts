import { defineConfig, searchForWorkspaceRoot } from 'vite'
import vue from '@vitejs/plugin-vue'
import { federation } from '@module-federation/vite'
import { build, remote, componentStyles } from '../remote'
import pkg from './package.json'

export default defineConfig(async ({ command }) => ({
  base: './',
  build,
  ...(await componentStyles(command, __dirname, searchForWorkspaceRoot(__dirname))),

  plugins: [vue(), federation(remote('extension.bilibili', __dirname, pkg))],
}))
