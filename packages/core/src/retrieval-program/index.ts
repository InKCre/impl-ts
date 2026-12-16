import {
  CapabilityDelegationUnavailable,
  PeerManager,
  PeerProtocolResponseSchema,
  type PeerRef,
} from '../peer'
import { PeerHTTPResponseFormatError } from '../peer/http'
import {
  RetrievalProgramResultSchema,
  RetrievalProgramSchema,
  type RetrievalProgram,
  type RetrievalProgramResult,
  type RetrievalStep,
} from './schema'

export * from './schema'

export const RETRIEVAL_PROGRAM_CAPABILITY = 'core.retrieval_program.v1'

export class RetrievalProgramDelegationError extends Error {}

const UNAVAILABLE_STATUSES = [404, 405, 501]

function unavailable(status: number): CapabilityDelegationUnavailable {
  return new CapabilityDelegationUnavailable(
    `Retrieval program endpoint unavailable (HTTP ${status})`
  )
}

export class RetrievalProgramManager {
  /** Execute POST /retrieval/programs through the Peer advertising this capability. */
  static async run(
    program: RetrievalProgram,
    routeToPeer: PeerRef | null = null
  ): Promise<RetrievalProgramResult> {
    const validatedProgram = RetrievalProgramSchema.parse(program)
    const delegated = await PeerManager.delegate(
      RETRIEVAL_PROGRAM_CAPABILITY,
      { body: { program: validatedProgram } },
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
    if (UNAVAILABLE_STATUSES.includes(response.status)) throw unavailable(response.status)
    if (response.status !== 200) {
      throw new RetrievalProgramDelegationError(
        `Retrieval program Peer returned HTTP ${response.status}`
      )
    }
    return RetrievalProgramResultSchema.parse(response.body)
  }
}

export function createFeatureRetrievalProgram(
  query: string,
  features: Extract<RetrievalStep, { op: 'feature' }>['features'] = ['lexical', 'semantic']
): RetrievalProgram {
  return {
    version: 1,
    steps: [{ id: 'features', op: 'feature', query, features }],
    output: 'features',
  }
}

export function createGraphRecallProgram(query: string): RetrievalProgram {
  const program = createFeatureRetrievalProgram(query)
  program.steps.push(
    { id: 'related', op: 'propagate', from: 'features' },
    { id: 'combined', op: 'fuse', inputs: ['features', 'related'], limit: 40 }
  )
  return { ...program, output: 'combined' }
}
