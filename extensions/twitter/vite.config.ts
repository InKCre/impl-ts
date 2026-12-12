import path from 'node:path'
import { defineConfig, searchForWorkspaceRoot } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueJsx from '@vitejs/plugin-vue-jsx'
import { federation } from '@module-federation/vite'
import { build, remote, componentStyles } from '../remote'
import pkg from './package.json'

export default defineConfig(async ({ command }) => ({
  base: './',
  build,
  ...(await componentStyles(command, __dirname, searchForWorkspaceRoot(__dirname))),

  plugins: [
    vue(),
    vueJsx(),
    federation(
      remote('extension.twitter', __dirname, pkg, {
        './components/ContentTweet': path.resolve(
          __dirname,
          'src/components/contentTweet/contentTweet.vue'
        ),
      })
    ),
  ],
}))
