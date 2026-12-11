/**
 * Sky UsdsPsmWrapper: `sellGem` and `buyGem`.
 *
 * ABI transcribed from `src/UsdsPsmWrapper.sol:UsdsPsmWrapper`, verified on
 * Sourcify (exact match). See MORPHO-1INCH.md.
 *
 * The gem is USDC, 6 decimals. `sellGem(usr, gemAmt)` pulls `gemAmt` USDC from
 * the sender and sends USDS to `usr`. `buyGem(usr,
 * gemAmt)` pulls USDS from the sender, `gemAmt * 1e12` plus the `tout` fee, and
 * sends `gemAmt` USDC to `usr`.
 */

import type { Address } from 'viem'
import { decodeFunctionData, parseAbi } from 'viem'
import type { DecodedFunction } from './types.js'
import {
  describeAmount,
  notDecodedNode,
  placeNode,
  selectorOf,
  withReencode,
  readableAmount,
  actorName,
  type TreeCallInput,
  type TreeContext,
} from './tree-common.js'

export const USDS_PSM_WRAPPER_ADDRESS: Address = '0xA188EEC8F81263234dA3622A406892F3D630f98c'

/**
 * The wrapper's gem (USDC), its output token (USDS) and its decimal conversion
 * factor. Read from the wrapper's `gem()`, `usds()` and
 * `to18ConversionFactor()` at block 26515865. They are immutables.
 */
export const USDS_PSM_WRAPPER_GEM: Address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
export const USDS_PSM_WRAPPER_USDS: Address = '0xdC035D45d973E3EC169d2276DDab16f1e407384F'
export const USDS_PSM_WRAPPER_TO18_FACTOR = 10n ** 12n

export const USDS_PSM_WRAPPER_ABI = parseAbi([
  'function sellGem(address usr, uint256 gemAmt) returns (uint256 usdsOutWad)',
  'function buyGem(address usr, uint256 gemAmt) returns (uint256 usdsInWad)',
])

/** `sellGem(address,uint256)`. */
export const SELL_GEM_SELECTOR = '0x95991276'
/** `buyGem(address,uint256)`. */
export const BUY_GEM_SELECTOR = '0x8d7ef9bb'

/** Decode a call to the UsdsPsmWrapper as a tree node. */
export function decodeUsdsPsmWrapperNode(call: TreeCallInput, ctx: TreeContext): DecodedFunction {
  const selector = selectorOf(call.data)
  if (selector !== SELL_GEM_SELECTOR && selector !== BUY_GEM_SELECTOR) {
    return notDecodedNode(
      call,
      `The tool decodes only sellGem and buyGem on UsdsPsmWrapper. The selector is ${selector}.`
    )
  }

  let decoded: ReturnType<typeof decodeFunctionData<typeof USDS_PSM_WRAPPER_ABI>>
  try {
    decoded = decodeFunctionData({ abi: USDS_PSM_WRAPPER_ABI, data: call.data })
  } catch (error) {
    return notDecodedNode(
      call,
      'The calldata does not decode against the UsdsPsmWrapper ABI.'
    )
  }

  const [usr, gemAmt] = decoded.args
  const gem = describeAmount(ctx.network, USDS_PSM_WRAPPER_GEM, gemAmt)
  const node: DecodedFunction = {
    name: decoded.functionName,
    signature: `${decoded.functionName}(address,uint256)`,
    parameters: [
      { name: 'usr', type: 'address', value: usr },
      { name: 'gemAmt', type: 'uint256', value: gemAmt },
    ],
    explanation:
      decoded.functionName === 'sellGem'
        ? `sellGem: the sender sells ${gem} to the Sky Peg Stability Module (PSM) through UsdsPsmWrapper. ` +
          `UsdsPsmWrapper transfers the USDS to ${usr}.`
        : `buyGem: the sender buys ${gem} from the Sky Peg Stability Module (PSM) through UsdsPsmWrapper. ` +
          `UsdsPsmWrapper transfers the USDC to ${usr}.`,
    riskLevel: 'low',
  }
  placeNode(node, call)
  // The title carries the action. The addresses go in rows. The USDS amount is
  // not in the arguments, so no sentence states it.
  const gemText = readableAmount(ctx.network, USDS_PSM_WRAPPER_GEM, gemAmt)
  const actor = actorName(ctx)
  if (decoded.functionName === 'sellGem') {
    node.title = `${actor} sells ${gemText} to the Sky Peg Stability Module (PSM) for USDS.`
    node.rows = [
      ...(ctx.executor ? [{ label: 'USDC from', value: ctx.executor }] : []),
      { label: 'USDS to', value: usr },
    ]
  } else {
    node.title = `${actor} buys ${gemText} from the Sky Peg Stability Module (PSM) with USDS.`
    node.rows = [
      ...(ctx.executor ? [{ label: 'USDS from', value: ctx.executor }] : []),
      { label: 'USDC to', value: usr },
    ]
  }
  return withReencode(node, USDS_PSM_WRAPPER_ABI, decoded.functionName, decoded.args, call.data)
}
