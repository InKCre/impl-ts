import { resolverLifecycle } from '@inkcre/ext-dev-utils/resolvers'
import { LocalFileResolver, LocalFileV2Resolver } from './resolver'

export default resolverLifecycle(LocalFileResolver, LocalFileV2Resolver)
