import { createApp, h, type Component } from 'vue'
import '@inkcre/ui-web/styles'
import { createPinia } from 'pinia'
import { createRouter, createWebHistory, RouterView, type RouteRecordRaw } from 'vue-router'
import type { ExtensionModule } from '@inkcre/core'
import DevLayout from './components/Layout.vue'

export interface BootstrapOptions {
  rootComponent: Component
  extensionModule: ExtensionModule | { default: ExtensionModule }
  routes?: RouteRecordRaw[]
}

export async function bootstrapExtension({
  rootComponent,
  extensionModule,
  routes = [],
}: BootstrapOptions) {
  const app = createApp(rootComponent)
  const pinia = createPinia()
  const router = createRouter({
    history: createWebHistory(),
    routes: [{ path: '/', children: routes }],
  })
  app.use(pinia).use(router)

  const extension = 'default' in extensionModule ? extensionModule.default : extensionModule
  await extension.initialize?.()
  await extension.activate?.()
  app.mount('#app')
  window.addEventListener('beforeunload', async () => {
    await extension.deactivate?.()
    await extension.dispose?.()
  })
  return { app, router, pinia }
}

export function previewExtension(
  extensionName: string,
  extensionModule: ExtensionModule,
  component: Component
) {
  void bootstrapExtension({
    rootComponent: () => h(DevLayout, { extensionName }, () => h(RouterView)),
    extensionModule,
    routes: [{ path: '/', component }],
  }).catch((error: unknown) => console.error(`Failed to start ${extensionName}`, error))
}
