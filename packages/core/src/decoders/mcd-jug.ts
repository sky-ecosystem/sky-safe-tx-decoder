/**
 * MCD Jug `drip(bytes32 ilk)`.
 *
 * Address: the Sky chainlog entry MCD_JUG on Ethereum mainnet. ABI from
 * `Jug.sol:Jug`, verified on Sourcify (exact match). `drip` has no access
 * control. It computes the stability fee accrued for the collateral type
 * since the last drip, adds it to the collateral type's rate in the MCD Vat
 * with `vat.fold`, and sets `rho` to the current time. It does not change the
 * fee rate (`duty`).
 */

import type { Address, Hex } from 'viem'
import { decodeFunctionData, hexToString, parseAbi } from 'viem'
import type { DecodedFunction } from './types.js'
import {
  actorName,
  notDecodedNode,
  placeNode,
  selectorOf,
  senderRows,
  withReencode,
  type TreeCallInput,
  type TreeContext,
} from './tree-common.js'

export const MCD_JUG_ADDRESS: Address = '0x19c0976f590D67707E62397C87829d896Dc0f1F1'

export const MCD_JUG_ABI = parseAbi(['function drip(bytes32 ilk) returns (uint256 rate)'])

/** `drip(bytes32)`. */
export const JUG_DRIP_SELECTOR = '0x44e2a5a8'

/**
 * The ASCII label of a collateral type, for example "ETH-A". Undefined
 * when the bytes32 is not printable ASCII followed by zero bytes.
 */
export function ilkLabel(ilk: Hex): string | undefined {
  const trimmed = ilk.toLowerCase().replace(/(00)+$/, '')
  if (trimmed === '0x') return undefined
  const text = hexToString(trimmed as Hex)
  return /^[\x20-\x7e]+$/.test(text) ? text : undefined
}

/** Decode a call to the MCD Jug as a tree node. */
export function decodeJugNode(call: TreeCallInput, ctx: TreeContext): DecodedFunction {
  const selector = selectorOf(call.data)
  if (selector !== JUG_DRIP_SELECTOR) {
    return notDecodedNode(call, `The tool decodes only drip on the MCD Jug. The selector is ${selector}.`)
  }
  let ilk: Hex
  try {
    ilk = decodeFunctionData({ abi: MCD_JUG_ABI, data: call.data }).args[0]
  } catch {
    return notDecodedNode(call, 'The calldata does not decode against the MCD Jug ABI.')
  }
  const label = ilkLabel(ilk)
  const node: DecodedFunction = {
    name: 'drip',
    signature: 'drip(bytes32)',
    parameters: [{ name: 'ilk', type: 'bytes32', value: ilk }],
    explanation: `drip on the MCD Jug ${MCD_JUG_ADDRESS} for the collateral type ${label ?? ilk}.`,
    riskLevel: 'none',
  }
  placeNode(node, call)
  node.title = label
    ? `${actorName(ctx)} updates the accrued stability fee of the ${label} collateral type in the MCD Jug.`
    : `${actorName(ctx)} updates the accrued stability fee of the collateral type in the Collateral type row in the MCD Jug.`
  node.rows = [{ label: 'Collateral type', value: label ?? ilk }, ...senderRows(ctx)]
  node.detailRows = [
    { label: 'Collateral type (bytes32)', value: ilk },
    {
      label: 'Effect',
      value:
        'The MCD Jug adds the stability fee accrued since the last drip to the rate of the collateral type in the MCD Vat. ' +
        'The MCD Jug does not change the fee rate.',
    },
  ]
  return withReencode(node, MCD_JUG_ABI, 'drip', [ilk], call.data)
}
