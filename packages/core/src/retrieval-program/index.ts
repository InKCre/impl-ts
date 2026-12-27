import {
  CapabilityDelegationUnavailable,
  PeerManager,
  PeerProtocolResponseSchema,
  type PeerRef,
} from '../peer'
import { PeerHTTPResponseFormatError } from '../peer/http'
import {
  RetrievalProgramResultSchema,
  RetrievalProgramErrorSchema,
  RetrievalProgramRequestSchema,
  type RetrievalProgramErrorDetails,
  type RetrievalProgramRequest,
  type RetrievalProgramResult,
} from './schema'

export * from './schema'

export const RETRIEVAL_PROGRAM_CAPABILITY = 'core.retrieval_program.v2'
export const PAGED_RETRIEVAL_PROGRAM_CAPABILITY = 'core.retrieval_program.v3'

type ProgramCapability =
  | typeof RETRIEVAL_PROGRAM_CAPABILITY
  | typeof PAGED_RETRIEVAL_PROGRAM_CAPABILITY

export class RetrievalProgramDelegationError extends Error {}

export class RetrievalProgramError extends RetrievalProgramDelegationError {
  constructor(readonly details: RetrievalProgramErrorDetails) {
    super(details.message)
    this.name = 'RetrievalProgramError'
  }
}

const UNAVAILABLE_STATUSES = [404, 405, 501]

function unavailable(status: number): CapabilityDelegationUnavailable {
  return new CapabilityDelegationUnavailable(
    `Retrieval program endpoint unavailable (HTTP ${status})`
  )
}

export class RetrievalProgramManager {
  /**
   * Execute POST /retrieval/programs through the Peer advertising this capability.
   * A continuation updates the latest state and returns the same session ID.
   * Concurrent turns based on the same state can fail with `session_conflict`.
   */
  static async run(
    request: RetrievalProgramRequest,
    routeToPeer: PeerRef | null = null,
    capability: ProgramCapability = RETRIEVAL_PROGRAM_CAPABILITY
  ): Promise<RetrievalProgramResult> {
    return (await this.runWithPeer(request, routeToPeer, capability)).result
  }

  /** Continue a remote session or a ranked program on the Peer that executed it. */
  static async runWithPeer(
    request: RetrievalProgramRequest,
    routeToPeer: PeerRef | null = null,
    capability: ProgramCapability = RETRIEVAL_PROGRAM_CAPABILITY
  ): Promise<{ peer: PeerRef; result: RetrievalProgramResult }> {
    const body = RetrievalProgramRequestSchema.parse(request)
    const { peer, response: delegated } = await PeerManager.delegateWithPeer(
      capability,
      { body },
      routeToPeer
    ).catch((error: unknown) => {
      if (
        error instanceof PeerHTTPResponseFormatError &&
        UNAVAILABLE_STATUSES.includes(error.status)
      ) {
        throw unavailable(error.status)
      }
      throw error
    })
    const response = PeerProtocolResponseSchema.parse(delegated)
    if (response.status !== 200) {
      const error = RetrievalProgramErrorSchema.safeParse(response.body)
      if (error.success) throw new RetrievalProgramError(error.data)
      if (UNAVAILABLE_STATUSES.includes(response.status)) throw unavailable(response.status)
      throw new RetrievalProgramDelegationError(
        `Retrieval program Peer returned HTTP ${response.status}`
      )
    }
    return { peer, result: RetrievalProgramResultSchema.parse(response.body) }
  }
}
