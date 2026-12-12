import { previewExtension } from '@inkcre/ext-dev-utils'
import '@inkcre/ui-web/styles'
import extension from './index'
import Preview from './MemosSetup.vue'

previewExtension('Memos Extension', extension, Preview)
