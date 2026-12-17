import { resolverLifecycle } from '@inkcre/ext-dev-utils/resolvers'
import {
  EmailResolver,
  MailboxResolver,
  EmailAddressResolver,
  MailFlagResolver,
  MailMimePartResolver,
  MailingListResolver,
  NewsletterHtmlResolver,
  NewsletterTextResolver,
} from './resolver'

export default resolverLifecycle(
  EmailResolver,
  MailboxResolver,
  EmailAddressResolver,
  MailFlagResolver,
  MailMimePartResolver,
  MailingListResolver,
  NewsletterHtmlResolver,
  NewsletterTextResolver
)
