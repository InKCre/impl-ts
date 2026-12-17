import { previewExtension } from '@inkcre/ext-dev-utils'
import '@inkcre/ui-web/styles'
import extension, { registerBilibili } from './index'
import Preview from './BilibiliSetup.vue'

previewExtension('B 站收藏夹', { ...extension, initialize: registerBilibili }, Preview)
