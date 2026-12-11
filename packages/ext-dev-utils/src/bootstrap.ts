import { createApp, type Component } from 'vue'
import '@inkcre/ui-web/styles'
import { createPinia } from 'pinia'
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'
import type { ExtensionModule } from '@inkcre/core'

export interface BootstrapOptions {
  rootComponent: Component
  extensionModule: ExtensionModule | { default: ExtensionModule }
  routes?: RouteRecordRaw[]
}

/**
 * Bootstrap an extension for development.
 *
 * This function:
 * 1. Creates a Vue app with Pinia and Router
 * 2. Initializes and activates the extension
 * 3. Mounts the app to #app
 * 4. Registers cleanup handlers
 *
 * @param options - Bootstrap options
 * @returns The Vue app, router, and pinia instances
 */
export async function bootstrapExtension(options: BootstrapOptions) {
  const { rootComponent, extensionModule, routes = [] } = options

  const app = createApp(rootComponent)

  const pinia = createPinia()
  app.use(pinia)

  const router = createRouter({
    history: createWebHistory(),
    routes: [
      {
        path: '/',
        children: routes,
      },
    ],
  })
  app.use(router)

  const extension: ExtensionModule =
    'default' in extensionModule ? extensionModule.default : extensionModule

  if (extension.initialize) {
    console.log('[Extension Dev] Initializing extension...')
    await extension.initialize()
  }

  if (extension.activate) {
    console.log('[Extension Dev] Activating extension...')
    await extension.activate()
  }

  app.mount('#app')
  console.log('[Extension Dev] App mounted')

  window.addEventListener('beforeunload', async () => {
    console.log('[Extension Dev] Cleaning up...')
    if (extension.deactivate) {
      await extension.deactivate()
    }
    if (extension.dispose) {
      await extension.dispose()
    }
  })

  return { app, router, pinia }
}
