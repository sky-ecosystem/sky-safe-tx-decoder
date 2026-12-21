/**
 * Custom decoder for Sky Protocol StUsdsRateSetter
 *
 * Contract: 0x30784615252B13E1DbE2bDf598627eaC297Bf4C5 (Ethereum mainnet)
 *
 * The ABI below is transcribed from the source verified on Sourcify
 * (`src/StUsdsRateSetter.sol:StUsdsRateSetter`, solc 0.8.21+commit.d9974bed).
 * It is pinned to one address on one network. This decoder never guesses an
 * ABI from a selector lookup, and every decode is re-encoded and compared
 * against the raw calldata before it is returned.
 *
 * Output uses the plain-language format: a title, labeled rows and details.
 * The units of `set` are from the verified sources:
 *
 * - `strBps` and `dutyBps` are basis points. StUsdsRateSetter.sol lines 194
 *   to 209 pass them to `_calcRate`, which compares them with the `Cfg` bounds
 *   in basis points (lines 51, 165 and 166).
 * - `line` is RAD, 45 decimals of USDS. It must not exceed `maxLine`, which is
 *   RAD (lines 44 and 188). It is written to stUSDS `line`, which is RAD
 *   (StUsds.sol line 78).
 * - `cap` is wad, 18 decimals of USDS. It must not exceed `maxCap`, which is
 *   wad (lines 45 and 191). It is written to stUSDS `cap` (StUsds.sol line 77),
 *   which bounds the USDS deposited (StUsds.sol line 350).
 * - `set` runs `stusds.drip()` and `jug.drip(ilk)` before it writes each rate
 *   (lines 199 and 208).
 *
 * Docs: https://docs.sky.money/
 */

import type { Address, Hex } from 'viem'
import { decodeFunctionData, parseAbi } from 'viem'
import type { CustomDecoder, DecodedFunction, DecodedTransactionData } from './types.js'
import { bpsRate, checkReencode, singleCallResult } from './sky-common.js'
import {
  describeBudChange,
  describeFileById,
  describeFileGlobal,
  describeWardChange,
  usdsAmount,
  type RateSetterModule,
} from './rate-setter-common.js'

/**
 * StUsdsRateSetter ABI (external state-changing functions)
 */
const STUSDS_RATE_SETTER_ABI = parseAbi([
  // Rate / ceiling updates
  'function set(uint256 strBps, uint256 dutyBps, uint256 line, uint256 cap)',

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

/** How the titles name the StUsdsRateSetter. */
const MODULE: RateSetterModule = {
  name: 'the stUSDS rate setter',
  setCalls: 'stUSDS rate setter set calls',
  paramOwner: 'stUSDS rate setter',
  globalParams: ['bad', 'tau', 'toc', 'maxLine', 'maxCap'],
}

/**
 * StUsdsRateSetter contract decoder
 */
export class StUsdsRateSetterDecoder implements CustomDecoder {
  readonly contractAddress: Address = '0x30784615252B13E1DbE2bDf598627eaC297Bf4C5'
  readonly contractName = 'StUsdsRateSetter'
  readonly network = 'ethereum'

  canDecode(to: Address, data: Hex): boolean {
    return to.toLowerCase() === this.contractAddress.toLowerCase() && data.length > 10
  }

  decode(data: Hex): DecodedTransactionData {
    const { functionName, args } = decodeFunctionData({
      abi: STUSDS_RATE_SETTER_ABI,
      data,
    })

    const decodedArgs = (args ?? []) as readonly unknown[]
    const main = this.decodeFunction(functionName, decodedArgs)

    // Re-encode and byte-compare. viem's decoder ignores trailing calldata.
    return singleCallResult(main, checkReencode(STUSDS_RATE_SETTER_ABI, functionName, decodedArgs, data))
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
        throw new Error(`StUsdsRateSetter decoder has no case for ${functionName}`)
    }
  }
}

/** `set(uint256 strBps, uint256 dutyBps, uint256 line, uint256 cap)`. See the module comment for the units. */
function decodeSet(args: readonly unknown[]): DecodedFunction {
  const [strBps, dutyBps, line, cap] = args as [bigint, bigint, bigint, bigint]

  return {
    name: 'set',
    signature: 'set(uint256,uint256,uint256,uint256)',
    parameters: [
      { name: 'strBps', type: 'uint256', value: strBps },
      { name: 'dutyBps', type: 'uint256', value: dutyBps },
      { name: 'line', type: 'uint256', value: line },
      { name: 'cap', type: 'uint256', value: cap },
    ],
    title: 'The sender sets the stUSDS savings rate, stability fee, debt ceiling and supply cap.',
    rows: [
      { label: 'Savings rate', value: bpsRate(strBps) },
      { label: 'Stability fee', value: bpsRate(dutyBps) },
      { label: 'Debt ceiling', value: usdsAmount(line, 45) },
      { label: 'Supply cap', value: usdsAmount(cap, 18) },
    ],
    detailRows: [
      {
        label: 'Units',
        value: 'strBps and dutyBps are basis points. line is RAD, 45 decimals. cap is wad, 18 decimals.',
      },
    ],
    explanation: '',
    riskLevel: 'low',
  }
}
