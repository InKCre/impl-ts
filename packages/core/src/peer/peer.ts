import { z } from 'zod'
import { Z } from 'zod-class'
import { APIError, DBAPIClient } from '../base'
import { configStore } from '../config'
import { makeObjectProp, makeStringProp } from '../utils/vue-props'
import { PeerCapabilitySnapshotSchema } from './contracts'

export type PeerRef = string
export const PeerRefSchema = z.uuid()
export const makePeerProp = (value?: Peer) => makeObjectProp(value)
export const makePeerRefProp = (value?: PeerRef) => makeStringProp<PeerRef>(value)

export class Peer extends Z.class({
  id: PeerRefSchema.default(() => crypto.randomUUID()),
  name: z.string(),
  application_version: z.string().nullable().default(null),
  labels: z.array(z.string()).default([]),
  config: z.record(z.string(), z.unknown()).default({}),
  config_schema: z.record(z.string(), z.unknown()).default({}),
  capabilities: z.array(z.unknown()).default([]),
  lease_expires_at: z.coerce.date().nullable().default(null),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
}) {
  static dbApi: DBAPIClient<'peers', Peer> = new DBAPIClient<'peers', Peer>('peers', Peer)

  static async get(id: PeerRef): Promise<Peer> {
    return Peer.parse((await Peer.dbApi.from().select().eq('id', id).single().throwOnError()).data)
  }

  static async list(): Promise<Peer[]> {
    const result = await Peer.dbApi.from().select().order('name', { ascending: true })
    if (result.error) throw new APIError(result.error.message, result.status, result.error)
    return result.data.map((item) => Peer.parse(item))
  }

  static async listAsOptions(): Promise<Array<{ label: string; value: PeerRef }>> {
    return (await Peer.list()).map((peer) => ({
      label: `${peer.name} · ${peer.application_version ? `v${peer.application_version}` : 'version unknown'}`,
      value: peer.id,
    }))
  }

  static async getSelf(): Promise<Peer> {
    const peer = configStore.metaConfig.INKCRE_PEER_ID
    if (!peer) throw new Error('INKCRE_PEER_ID is not configured')
    return Peer.get(peer)
  }

  capabilitySnapshot() {
    return PeerCapabilitySnapshotSchema.parse(this.capabilities)
  }

  save(): Promise<void> {
    return updatePeer(this.id, { name: this.name, labels: this.labels, config: this.config })
  }

  saveName(name = this.name): Promise<void> {
    return updatePeer(this.id, { name })
  }

  saveConfig(config = this.config): Promise<void> {
    return updatePeer(this.id, { config })
  }

  async deleteIfOffline(): Promise<boolean> {
    // PostgreSQL removes this Peer's installations in the same transaction.
    const { data } = await Peer.dbApi
      .from()
      .delete()
      .eq('id', this.id)
      .or('lease_expires_at.is.null,lease_expires_at.lte.now')
      .select('id')
      .throwOnError()
    return data.length > 0
  }

  async delete(): Promise<void> {
    await Peer.dbApi.from().delete().eq('id', this.id).throwOnError()
  }
}

async function updatePeer(id: PeerRef, changes: Partial<Pick<Peer, 'name' | 'labels' | 'config'>>) {
  const { data } = await Peer.dbApi.update(changes).eq('id', id).select('id').throwOnError()
  if (!data.length) throw new APIError('Device not found. Refresh the device list.', 404)
}
