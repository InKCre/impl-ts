import { resolverLifecycle } from '@inkcre/ext-dev-utils/resolvers'
import { ArchiveMediaResolver, ArchivePostResolver, ArchiveUserResolver } from './resolver'
import TwitterSetupWizard from './components/twitterSetupWizard/twitterSetupWizard.vue'

export default {
  setup: { component: TwitterSetupWizard },
  ...resolverLifecycle(ArchivePostResolver, ArchiveUserResolver, ArchiveMediaResolver),
}
