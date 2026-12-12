import { resolverLifecycle } from '@inkcre/ext-dev-utils/resolvers'
import CalDAVSetup from './CalDAVSetup.vue'
import {
  CalendarResolver,
  CollectionResolver,
  ContactResolver,
  LegacyCalendarResolver,
  LegacyCollectionResolver,
  LegacyContactResolver,
} from './resolver'

export default {
  setup: { component: CalDAVSetup },
  ...resolverLifecycle(
    CalendarResolver,
    CollectionResolver,
    ContactResolver,
    LegacyCalendarResolver,
    LegacyCollectionResolver,
    LegacyContactResolver
  ),
}
