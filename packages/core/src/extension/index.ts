export {
  NativeDistributionSchema,
  ExtensionParticipationSchema,
  ExtensionParticipationModel,
  ExtensionRuntimeStatusSchema,
  type NativeDistribution,
  type ExtensionParticipation,
  type ExtensionInstallation,
  type ExtensionRuntimeStatus,
  ExtensionNameSchema,
  ExtensionVersionSchema,
  InstalledExtensionSchema,
  InstallExtensionInputSchema,
  normalizeExtensionSourceRepository,
  ExtensionModel,
  ExtensionPersistenceError,
  type ExtensionModule,
  type ExtensionSetupContribution,
  type InstalledExtension,
  type InstallExtensionInput,
  type ExtensionModelInstallInput,
} from './model'

export {
  DEFAULT_EXTENSION_REGISTRY_ORIGIN,
  ExtensionRegistryOriginResolver,
} from './registry-origin'

export {
  getGitHubExtensionDocumentation,
  getGitHubExtensionRelease,
  getGitHubPythonSetupRelease,
  listGitHubExtensionReleases,
  searchGitHubExtensionRepositories,
  supportsGitHubExtensionSdk,
  type GitHubExtensionDistribution,
  type GitHubExtensionRelease,
} from './github'
