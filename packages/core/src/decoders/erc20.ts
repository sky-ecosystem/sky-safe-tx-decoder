/**
 * ERC-20 `approve`, `transfer` and `transferFrom`, as call-tree nodes.
 *
 * Used only inside a decoded call tree, where nothing else decodes these
 * calls. It is not registered as a top-level decoder: a top-level ERC-20 call
 * keeps its Safe API decoding and re-encode check.
 *
 * The signatures are fixed by the ERC-20 standard. The amount is scaled only
 * for a token in the built-in token list.
 */

import type { Address } from 'viem'
import { decodeFunctionData, parseAbi } from 'viem'
import { getAddressTag } from '../utils/address-tags.js'
import type { DecodedFunction } from './types.js'
import {
  describeAmount,
  knownToken,
  notDecodedNode,
  placeNode,
  withReencode,
  type TreeCallInput,
  type TreeContext,
  actorName,
  partyName,
  senderRows,
  titleAmount,
  tokenName,
} from './tree-common.js'

export const ERC20_ABI = parseAbi([
  'function approve(address spender, uint256 amount) returns (bool)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function transferFrom(address from, address to, uint256 amount) returns (bool)',
])

/** `approve(address,uint256)`. */
export const ERC20_APPROVE_SELECTOR = '0x095ea7b3'
/** `transfer(address,uint256)`. */
export const ERC20_TRANSFER_SELECTOR = '0xa9059cbb'
/** `transferFrom(address,address,uint256)`. */
export const ERC20_TRANSFER_FROM_SELECTOR = '0x23b872dd'

export const ERC20_SELECTORS: readonly string[] = [
  ERC20_APPROVE_SELECTOR,
  ERC20_TRANSFER_SELECTOR,
  ERC20_TRANSFER_FROM_SELECTOR,
]

const MAX_UINT256 = (1n << 256n) - 1n



/**
 * Plain title and readable rows for an ERC-20 call. The title carries the
 * action. Each address goes in a row, where the renderers show its
 * address-book result. The token is the call's contract, so it has no row.
 */
function annotateErc20(
  node: DecodedFunction,
  decoded: ReturnType<typeof decodeFunctionData<typeof ERC20_ABI>>,
  token: Address,
  ctx: TreeContext
): void {
  const symbol = tokenName(ctx.network, token)
  const listed = knownToken(ctx.network, token) !== null
  const actor = actorName(ctx)
  const amountText = (amount: bigint) =>
    amount === MAX_UINT256 ? `an unlimited amount of ${listed ? symbol : 'the token'}` : titleAmount(ctx.network, token, amount)
  if (decoded.functionName === 'approve') {
    const [spender, amount] = decoded.args
    const name = partyName(spender, ctx, 'Spender')
    node.title =
      amount === 0n
        ? `${actor} sets the ${listed ? `${symbol} ` : ''}allowance of ${name} to 0.`
        : amount === MAX_UINT256
          ? `${actor} approves ${name} to spend ${amountText(amount)}.`
          : `${actor} approves ${name} to spend at most ${amountText(amount)}.`
    node.rows = [{ label: 'Spender', value: spender }, ...senderRows(ctx)]
    aboutRow(node, 'About the spender', spender)
  } else if (decoded.functionName === 'transfer') {
    const [to, amount] = decoded.args
    node.title = `${actor} transfers ${amountText(amount)} to ${partyName(to, ctx, 'To')}.`
    node.rows = [...(ctx.executor ? [{ label: 'From', value: ctx.executor }] : []), { label: 'To', value: to }]
    aboutRow(node, 'About the recipient', to)
  } else {
    const [from, to, amount] = decoded.args
    node.title =
      `${actor} transfers ${amountText(amount)} from ${partyName(from, ctx, 'From')} to ${partyName(to, ctx, 'To')}.`
    node.rows = [
      { label: 'From', value: from },
      { label: 'To', value: to },
      ...senderRows(ctx),
    ]
    aboutRow(node, 'About the recipient', to)
  }
}

/** The built-in one-line description of an account, when one exists. Not a warning. */
function aboutRow(node: DecodedFunction, label: string, address: Address): void {
  const tag = getAddressTag(address)
  if (tag && tag.source === 'built-in' && tag.description) node.rows = [...(node.rows ?? []), { label, value: tag.description }]
}

/** Decode an ERC-20 call as a tree node. */
export function decodeErc20Node(call: TreeCallInput, ctx: TreeContext): DecodedFunction {
  let decoded: ReturnType<typeof decodeFunctionData<typeof ERC20_ABI>>
  try {
    decoded = decodeFunctionData({ abi: ERC20_ABI, data: call.data })
  } catch (error) {
    return notDecodedNode(
      call,
      `The calldata does not decode as an ERC-20 call: ${error instanceof Error ? error.message : String(error)}.`
    )
  }

  const token = call.to
  let node: DecodedFunction
  if (decoded.functionName === 'approve') {
    const [spender, amount] = decoded.args
    const amountText =
      amount === MAX_UINT256 ? 'an unlimited amount (type(uint256).max)' : describeAmount(ctx.network, token, amount)
    node = {
      name: 'approve',
      signature: 'approve(address,uint256)',
      parameters: [
        { name: 'spender', type: 'address', value: spender },
        { name: 'amount', type: 'uint256', value: amount },
      ],
      explanation:
        amount === 0n
          ? `Sets the allowance of ${spender} on token ${token} to 0.`
          : `Approves ${spender} to spend ${amountText} of token ${token} from the sender.`,
      riskLevel: 'low',
    }
  } else if (decoded.functionName === 'transfer') {
    const [to, amount] = decoded.args
    node = {
      name: 'transfer',
      signature: 'transfer(address,uint256)',
      parameters: [
        { name: 'to', type: 'address', value: to },
        { name: 'amount', type: 'uint256', value: amount },
      ],
      explanation: `Transfers ${describeAmount(ctx.network, token, amount)} from the sender to ${to}.`,
      riskLevel: 'low',
    }
  } else {
    const [from, to, amount] = decoded.args
    node = {
      name: 'transferFrom',
      signature: 'transferFrom(address,address,uint256)',
      parameters: [
        { name: 'from', type: 'address', value: from },
        { name: 'to', type: 'address', value: to },
        { name: 'amount', type: 'uint256', value: amount },
      ],
      explanation: `Transfers ${describeAmount(ctx.network, token, amount)} from ${from} to ${to}. Uses the allowance of the sender.`,
      riskLevel: 'low',
    }
  }
  placeNode(node, call)
  annotateErc20(node, decoded, token, ctx)
  if (!knownToken(ctx.network, token)) {
    node.rows = [...(node.rows ?? []), { label: 'Note', value: 'This token is not in the token list. Amounts are in raw units.' }]
  }
  return withReencode(node, ERC20_ABI, decoded.functionName, decoded.args, call.data)
}
