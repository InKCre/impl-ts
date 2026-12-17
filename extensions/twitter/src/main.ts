import { previewExtension } from '@inkcre/ext-dev-utils'
import '@inkcre/ui-web/styles'
import extension from './index'
import Preview from './views/DevHome.vue'

previewExtension('Twitter Extension', extension, Preview)
