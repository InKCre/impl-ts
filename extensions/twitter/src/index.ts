import { resolverLifecycle } from '@inkcre/ext-dev-utils/resolvers'
import {
  ArchiveMediaResolver,
  ArchivePostResolver,
  ArchiveUserResolver,
  TweetResolver,
} from './resolver'
import TwitterSetupWizard from './components/twitterSetupWizard/twitterSetupWizard.vue'

const resolvers = resolverLifecycle(
  TweetResolver,
  ArchivePostResolver,
  ArchiveUserResolver,
  ArchiveMediaResolver
)

export default {
  setup: { component: TwitterSetupWizard },
  initialize: resolvers.initialize,
  async activate() {
    console.log('[Twitter Extension] Activated')
  },

  async deactivate() {
    console.log('[Twitter Extension] Deactivated')
  },

  async dispose() {
    console.log('[Twitter Extension] Disposed')
    await resolvers.dispose()
  },
}
