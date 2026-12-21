/**
 * Custom decoder for Sky Protocol SPBEAM
 * (Stability Parameter Bounded External Access Module)
 *
 * Contract: 0x36B072ed8AFE665E3Aa6DaBa79Decbec63752b22 (Ethereum mainnet)
 *
 * The ABI below is transcribed from the source verified on Sourcify (exact
 * match, verified 2025-04-08, `src/SPBEAM.sol:SPBEAM`, solc
 * 0.8.24+commit.e11b9ed9). It is pinned to one address on one network. This
 * decoder never guesses an ABI from a selector lookup, and every decode is
 * re-encoded and compared against the raw calldata before it is returned.
 *
 * Output uses the plain-language format: a title, labeled rows and details.
 * The units are from the verified source. See `rate-setter-common.ts`.
 * `set` takes basis points (`ParamChange.bps`, line 63). The output states what
 * the calldata says. It does not predict what SPBEAM does with it.
 *
 * Docs: https://docs.sky.money/
 */

import type { Address, Hex } from 'viem'
import { decodeFunctionData, parseAbi } from 'viem'
import type { CustomDecoder, DecodedFunction, DecodedTransactionData } from './types.js'
import { bpsRate, bytes32Text, checkReencode, singleCallResult, type Row } from './sky-common.js'
import {
  describeBudChange,
  describeFileById,
  describeFileGlobal,
  describeWardChange,
  type RateSetterModule,
} from './rate-setter-common.js'

/**
 * SPBEAM ABI (external state-changing functions).
 *
 * `set` takes an array of `ParamChange` structs, which ABI-encodes as
 * `(bytes32,uint256)[]`.
 */
const SPBEAM_ABI = parseAbi([
  // Bulk rate updates
  'function set((bytes32 id, uint256 bps)[] updates)',

  // Configuration
  'function file(bytes32 what, uint256 data)',
  'function file(bytes32 id, bytes32 what, uint256 data)',

  // Authorisation (wards)
  'function rely(address usr)',
  'function deny(address usr)',

  // Facilitator allowlist (buds)
  'function kiss(address usr)',
  'function diss(address usr)',
])

/** How the titles name SPBEAM. */
const MODULE: RateSetterModule = {
  name: 'SPBEAM',
  setCalls: 'SPBEAM set calls',
  paramOwner: 'SPBEAM',
  globalParams: ['bad', 'tau', 'toc'],
}

/** A single entry of the `updates` array passed to `set` */
interface ParamChange {
  id: Hex
  bps: bigint
}

/**
 * SPBEAM contract decoder
 */
export class SPBEAMDecoder implements CustomDecoder {
  readonly contractAddress: Address = '0x36B072ed8AFE665E3Aa6DaBa79Decbec63752b22'
  readonly contractName = 'SPBEAM'
  readonly network = 'ethereum'

  canDecode(to: Address, data: Hex): boolean {
    return to.toLowerCase() === this.contractAddress.toLowerCase() && data.length > 10
  }

  decode(data: Hex): DecodedTransactionData {
    const { functionName, args } = decodeFunctionData({
      abi: SPBEAM_ABI,
      data,
    })

    const decodedArgs = (args ?? []) as readonly unknown[]
    const main = this.decodeFunction(functionName, decodedArgs)

    // Re-encode and byte-compare. viem's decoder ignores bytes appended past
    // the end of the encoded arguments, so without this check a transaction
    // carrying extra trailing calldata would render as a clean, ordinary call.
    return singleCallResult(main, checkReencode(SPBEAM_ABI, functionName, decodedArgs, data))
  }

  getSupportedFunctions(): string[] {
    return ['set', 'file', 'rely', 'deny', 'kiss', 'diss']
  }

  /**
   * Dispatch to the per-function decoder. The ABI holds only these functions,
   * so `decodeFunctionData` throws on any other selector.
   */
  private decodeFunction(functionName: string, args: readonly unknown[]): DecodedFunction {
    switch (functionName) {
      case 'set':
        return decodeSet(args)
      case 'file':
        return args.length === 3
          ? describeFileById(MODULE, args[0] as Hex, args[1] as Hex, args[2] as bigint)
          : describeFileGlobal(MODULE, args[0] as Hex, args[1] as bigint)
      case 'rely':
      case 'deny':
        return describeWardChange(MODULE, functionName, args[0] as Address)
      case 'kiss':
      case 'diss':
        return describeBudChange(MODULE, functionName, args[0] as Address)
      default:
        throw new Error(`SPBEAM decoder has no case for ${functionName}`)
    }
  }
}

/**
 * `set((bytes32,uint256)[])`: one row per rate, in basis points.
 *
 * Each id is a right-padded ASCII bytes32, for example "ETH-A" or "SSR". The
 * full bytes32 is in the parameters, which the details show. An id that is not
 * ASCII shows its full bytes32 in its row.
 */
function decodeSet(args: readonly unknown[]): DecodedFunction {
  const updates = (args[0] ?? []) as readonly ParamChange[]

  // An id that is not ASCII gets its own row with the full bytes32, and the
  // rate goes on the next row.
  const rows: Row[] = updates.flatMap((update, i): Row[] => {
    const text = bytes32Text(update.id)
    return text
      ? [{ label: text, value: bpsRate(update.bps) }]
      : [
          { label: `Rate ${i + 1} id (bytes32)`, value: update.id },
          { label: `Rate ${i + 1}`, value: bpsRate(update.bps) },
        ]
  })

  // A repeated id shows as two rows, and an empty batch as "sets 0 Sky rates".
  // The rows state both, so neither carries a warning.
  return {
    name: 'set',
    signature: 'set((bytes32,uint256)[])',
    parameters: updates.map((update, i) => ({
      name: `updates[${i}] (${bytes32Text(update.id) ?? `Rate ${i + 1}`})`,
      type: '(bytes32,uint256)',
      value: `(${update.id}, ${update.bps.toString()})`,
    })),
    title: `The sender sets ${updates.length} Sky rate${updates.length === 1 ? '' : 's'} through SPBEAM.`,
    rows,
    explanation: '',
    riskLevel: 'low',
  }
}
