import { resolverLifecycle } from '@inkcre/ext-dev-utils/resolvers'
import { AccountResolver, RepositoryResolver, ListResolver } from './resolver'

export default resolverLifecycle(AccountResolver, RepositoryResolver, ListResolver)
