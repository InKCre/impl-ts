import { bootstrapExtension } from '@inkcre/ext-dev-utils'
import Extension from './index'
import App from './DevApp.vue'

import '@inkcre/ui-web/styles'

void bootstrapExtension({
  rootComponent: App,
  extensionModule: Extension,
  routes: [
    {
      path: '/',
      component: () => import('./views/DevHome.vue'),
    },
  ],
}).catch((error) => console.error('Failed to bootstrap Twitter extension:', error))
