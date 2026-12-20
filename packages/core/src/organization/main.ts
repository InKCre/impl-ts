import type { BlockRef } from '../info-base'
import { PeerManager, type PeerRef } from '../peer'
import { peerResponse } from '../peer/response'

export const RUMINATION_CAPABILITY = 'core.organization.rumination.v1'

export class OrganizationDelegationError extends Error {}

export class OrganizationManager {
  static async ruminate(block: BlockRef, routeToPeer: PeerRef | null = null): Promise<void> {
    const delegated = await PeerManager.delegate(
      RUMINATION_CAPABILITY,
      { body: { block } },
      routeToPeer
    )
    peerResponse(delegated, 204, 'Rumination', OrganizationDelegationError)
  }
}
