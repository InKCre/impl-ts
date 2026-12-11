import type { Adapter as ConfigAdapter } from 'zod-config'

export interface ConfigAdapterWithWrite extends ConfigAdapter {
  write: (data: Record<string, unknown>) => Promise<void>
}

export const CONFIG_STORAGE_KEY = 'inkcre_app_config'

export type { MetaConfig, PeerConfig } from './schema'
