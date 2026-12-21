/**
 * Morpho Bundler3 and Morpho GeneralAdapter1, as call-tree node decoders.
 *
 * Bundler3 runs a list of `Call`s. GeneralAdapter1 is the adapter a bundle
 * calls for token transfers and Morpho actions. `morphoFlashLoan` borrows from
 * Morpho, and Morpho calls back into GeneralAdapter1, which re-enters Bundler3
 * with the callback bytes as a second `Call[]`. That callback runs inside the
 * flash loan.
 *
 * ABIs are transcribed from the source verified on Sourcify. See
 * MORPHO-1INCH.md for each contract's provenance.
 */

import type { Address, Hex } from 'viem'
import { decodeAbiParameters, decodeFunctionData, encodeAbiParameters, keccak256, parseAbi, parseAbiParameters } from 'viem'
import type { DecodedFunction } from './types.js'
import { classifyReencode } from '../utils/reencode.js'
import {
  describeAmount,
  liftChildRisk,
  notDecodedNode,
  placeNode,
  sameAddress,
  selectorOf,
  warn,
  withReencode,
  childPath,
  titleAmount,
  knownToken,
  actorName,
  partyName,
  senderRows,
  tokenName,
  type TreeCallInput,
  type TreeContext,
} from './tree-common.js'

/** Morpho Bundler3 on Ethereum mainnet. `src/Bundler3.sol:Bundler3`. */
export const BUNDLER3_ADDRESS: Address = '0x6566194141eefa99Af43Bb5Aa71460Ca2Dc90245'

/**
 * Morpho GeneralAdapter1 on Ethereum mainnet.
 * `src/adapters/EthereumGeneralAdapter1.sol:EthereumGeneralAdapter1`.
 */
export const GENERAL_ADAPTER1_ADDRESS: Address = '0x4A6c312ec70E8747a587EE860a0353cd42Be0aE0'

/**
 * Bundler3, from `src/Bundler3.sol` and `src/interfaces/IBundler3.sol`.
 * `struct Call { address to; bytes data; uint256 value; bool skipRevert; bytes32 callbackHash; }`.
 */
export const BUNDLER3_ABI = parseAbi([
  'struct Call { address to; bytes data; uint256 value; bool skipRevert; bytes32 callbackHash; }',
  'function multicall(Call[] bundle) payable',
  'function reenter(Call[] bundle)',
])

/** `multicall((address,bytes,uint256,bool,bytes32)[])`. */
export const BUNDLER3_MULTICALL_SELECTOR = '0x374f435d'
/** `reenter((address,bytes,uint256,bool,bytes32)[])`. */
export const BUNDLER3_REENTER_SELECTOR = '0x803a7fba'

/** The functions of GeneralAdapter1 that are decoded, from `src/adapters/`. */
export const GENERAL_ADAPTER1_ABI = parseAbi([
  'function morphoFlashLoan(address token, uint256 assets, bytes data)',
  'function erc20Transfer(address token, address receiver, uint256 amount)',
  'function erc20TransferFrom(address token, address receiver, uint256 amount)',
])

/** `morphoFlashLoan(address,uint256,bytes)`. */
export const MORPHO_FLASH_LOAN_SELECTOR = '0xe2975912'
/** `erc20Transfer(address,address,uint256)`. */
export const GA1_ERC20_TRANSFER_SELECTOR = '0x3790767d'
/** `erc20TransferFrom(address,address,uint256)`. */
export const GA1_ERC20_TRANSFER_FROM_SELECTOR = '0xd96ca0b9'


/** The Bundler3 `Call` tuple, for decoding a flash-loan callback. */
const CALL_ARRAY = parseAbiParameters('(address to, bytes data, uint256 value, bool skipRevert, bytes32 callbackHash)[]')

const MAX_AMOUNT = (1n << 256n) - 1n

const ZERO_HASH: Hex = '0x0000000000000000000000000000000000000000000000000000000000000000'

/** One Bundler3 `Call`, as decoded. */
export interface Bundler3Call {
  to: Address
  data: Hex
  value: bigint
  skipRevert: boolean
  callbackHash: Hex
}

/** A flash-loan callback, decoded as `Call[]`. */
export type CallbackDecoding =
  | { ok: true; calls: Bundler3Call[]; trailing?: Hex; extraBytes?: number }
  | { ok: false; error: string }

/**
 * Decode callback bytes as `abi.encode(Call[])`, and re-encode them to prove
 * the decoding covers them.
 *
 * GeneralAdapter1 passes these bytes to `Bundler3.reenter` unchanged, as its
 * calldata after the selector. Bundler3 ignores bytes past the encoded array,
 * so trailing bytes leave the calls correct. A re-encoding that differs in any
 * other way is reported as not decoded.
 */
export function decodeCallbackBundle(callback: Hex): CallbackDecoding {
  let calls: Bundler3Call[]
  try {
    const [decoded] = decodeAbiParameters(CALL_ARRAY, callback)
    calls = decoded.map(call => ({ ...call }))
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  let reencoded: Hex
  try {
    reencoded = encodeAbiParameters(CALL_ARRAY, [calls])
  } catch (error) {
    return { ok: false, error: `could not re-encode: ${error instanceof Error ? error.message : String(error)}` }
  }
  // classifyReencode needs a selector-sized prefix. Prefix both with the same
  // four bytes so an empty or short encoding is still compared exactly.
  const verdict = classifyReencode(`0x00000000${callback.slice(2)}` as Hex, `0x00000000${reencoded.slice(2)}` as Hex)
  if (verdict.kind === 'exact') return { ok: true, calls }
  if (verdict.kind === 'trailing') {
    return { ok: true, calls, trailing: verdict.trailing, extraBytes: verdict.extraBytes }
  }
  return { ok: false, error: 'the bytes are not in the standard Call[] encoding' }
}

/** Decode the outer `multicall` of a Bundler3 call, or null when it is not one. */
export function decodeBundler3Multicall(data: Hex): Bundler3Call[] | null {
  try {
    const { functionName, args } = decodeFunctionData({ abi: BUNDLER3_ABI, data })
    if (functionName !== 'multicall') return null
    return args[0].map(call => ({ ...call }))
  } catch {
    return null
  }
}

/**
 * Decode a list of Bundler3 calls into tree nodes.
 *
 * Each `Call` becomes one node: the decoding of its `data`, with its `to`,
 * `value`, `skipRevert` and `callbackHash` as envelope fields. Every call in a
 * Bundler3 bundle is sent by Bundler3, so Bundler3 is the executor.
 */
export function decodeBundlerCalls(
  calls: readonly Bundler3Call[],
  parentPath: string,
  locationOf: (step: number) => string,
  ctx: TreeContext
): DecodedFunction[] {
  return calls.map((call, i) => {
    const path = childPath(parentPath, i + 1)
    const node = ctx.decode(
      {
        to: call.to,
        data: call.data,
        path,
        location: locationOf(i + 1),
        callbackHash: call.callbackHash,
        callFields: [
          { name: 'value', type: 'uint256', value: call.value },
          { name: 'skipRevert', type: 'bool', value: call.skipRevert },
          { name: 'callbackHash', type: 'bytes32', value: call.callbackHash },
        ],
      },
      { ...ctx, executor: BUNDLER3_ADDRESS, depth: ctx.depth + 1 }
    )
    // Envelope facts, stated plainly.
    if (call.skipRevert) {
      node.rows = [...(node.rows ?? []), { label: 'If the step reverts', value: 'Morpho Bundler3 executes the next step.' }]
    }
    if (call.value !== 0n) {
      node.rows = [...(node.rows ?? []), { label: 'ETH sent', value: `${call.value.toString()} wei` }]
    }
    // A non-zero callbackHash lets the call's target re-enter Bundler3 once
    // with any bundle of that hash. Only a GeneralAdapter1 flash loan's
    // callback is decoded; on any other call, the calls that would execute
    // are not in the transaction, so it is high risk.
    const decodedCallback = node.name === 'morphoFlashLoan' && sameAddress(call.to, GENERAL_ADAPTER1_ADDRESS)
    const openCallback = call.callbackHash.toLowerCase() !== ZERO_HASH && !decodedCallback
    // The callbackHash field shows only with its warning. A zero hash, or one
    // the flash-loan decoder checks against its steps, is not for a signer.
    if (!openCallback && node.callFields) {
      node.callFields = node.callFields.filter(field => field.name !== 'callbackHash')
    }
    if (openCallback) {
      warn(
        node,
        'high',
        `⚠️ The step has a non-zero callbackHash. The address in the Contract row can re-enter Morpho Bundler3 ` +
          `with steps outside the Safe transaction. Ask the proposer for those steps before signing.`
      )
    }
    return node
  })
}

/** Decode a call to Bundler3 as a tree node. */
export function decodeBundler3Node(call: TreeCallInput, ctx: TreeContext): DecodedFunction {
  let functionName: 'multicall' | 'reenter'
  let bundle: Bundler3Call[]
  try {
    const decoded = decodeFunctionData({ abi: BUNDLER3_ABI, data: call.data })
    functionName = decoded.functionName
    bundle = decoded.args[0].map(entry => ({ ...entry }))
  } catch (error) {
    return notDecodedNode(
      call,
      `The calldata does not decode as Morpho Bundler3 multicall or reenter.`
    )
  }

  const node: DecodedFunction = {
    name: functionName,
    signature: `${functionName}((address,bytes,uint256,bool,bytes32)[])`,
    parameters: [{ name: 'calls', type: 'uint256', value: BigInt(bundle.length) }],
    explanation:
      functionName === 'multicall'
        ? `Calls Morpho Bundler3 ${BUNDLER3_ADDRESS} with ${bundle.length} step${bundle.length === 1 ? '' : 's'}. ` +
          `Bundler3 executes the steps in order. GeneralAdapter1 erc20TransferFrom transfers tokens from the ` +
          `sender of this call.`
        : `Re-enters Morpho Bundler3 ${BUNDLER3_ADDRESS} with ${bundle.length} step${bundle.length === 1 ? '' : 's'}. ` +
          `Bundler3 accepts a re-entry only with the hash that the current step names.`,
    riskLevel: 'low',
  }
  placeNode(node, call)
  const one = bundle.length === 1
  const steps = `${bundle.length} step${one ? '' : 's'}`
  const actor = actorName(ctx)
  node.title =
    (functionName === 'reenter' ? `${actor} re-enters Morpho Bundler3 with ${steps}.` : `${actor} calls Morpho Bundler3 with ${steps}.`) +
    (one ? '' : ' Morpho Bundler3 executes the steps in order.')
  const sender = senderRows(ctx)
  if (sender.length > 0) node.rows = sender
  node.children = decodeBundlerCalls(bundle, call.path, step => `Step ${step}`, {
    ...ctx,
    initiator: functionName === 'multicall' ? ctx.executor : ctx.initiator,
  })
  withReencode(node, BUNDLER3_ABI, functionName, [bundle], call.data)
  return liftChildRisk(node)
}

/** Decode a call to GeneralAdapter1 as a tree node. */
export function decodeGeneralAdapter1Node(call: TreeCallInput, ctx: TreeContext): DecodedFunction {
  const selector = selectorOf(call.data)
  if (
    selector !== MORPHO_FLASH_LOAN_SELECTOR &&
    selector !== GA1_ERC20_TRANSFER_SELECTOR &&
    selector !== GA1_ERC20_TRANSFER_FROM_SELECTOR
  ) {
    return notDecodedNode(
      call,
      `The tool decodes only morphoFlashLoan, erc20Transfer and erc20TransferFrom on GeneralAdapter1. The ` +
        `selector is ${selector}.`
    )
  }

  let decoded: ReturnType<typeof decodeFunctionData<typeof GENERAL_ADAPTER1_ABI>>
  try {
    decoded = decodeFunctionData({ abi: GENERAL_ADAPTER1_ABI, data: call.data })
  } catch (error) {
    return notDecodedNode(
      call,
      `The calldata does not decode against the GeneralAdapter1 ABI.`
    )
  }

  if (decoded.functionName === 'morphoFlashLoan') {
    const [token, assets, callback] = decoded.args
    return decodeFlashLoan(call, ctx, token, assets, callback, decoded.args)
  }

  const [token, receiver, amount] = decoded.args
  const amountText =
    amount === (1n << 256n) - 1n
      ? `the whole balance (type(uint256).max) of token ${token}`
      : describeAmount(ctx.network, token, amount)
  const node: DecodedFunction =
    decoded.functionName === 'erc20Transfer'
      ? {
          name: 'erc20Transfer',
          signature: 'erc20Transfer(address,address,uint256)',
          parameters: [
            { name: 'token', type: 'address', value: token },
            { name: 'receiver', type: 'address', value: receiver },
            { name: 'amount', type: 'uint256', value: amount },
          ],
          explanation: `Transfers ${amountText} from the balance of GeneralAdapter1 ${GENERAL_ADAPTER1_ADDRESS} to ${receiver}.`,
          riskLevel: 'low',
        }
      : {
          name: 'erc20TransferFrom',
          signature: 'erc20TransferFrom(address,address,uint256)',
          parameters: [
            { name: 'token', type: 'address', value: token },
            { name: 'receiver', type: 'address', value: receiver },
            { name: 'amount', type: 'uint256', value: amount },
          ],
          explanation:
            `Transfers ${amountText} to ${receiver} from the account that called Bundler3 multicall. ` +
            `GeneralAdapter1 uses that account's allowance to GeneralAdapter1.`,
          riskLevel: 'low',
        }
  placeNode(node, call)
  // type(uint256).max moves a whole balance: the adapter's own for
  // erc20Transfer, and the Bundler3 sender's (balanceOf(initiator)) for
  // erc20TransferFrom.
  const symbol = knownToken(ctx.network, token) ? `${tokenName(ctx.network, token)} ` : 'token '
  const initiatorName = ctx.initiator ? partyName(ctx.initiator, ctx, 'From') : 'the account that calls Morpho Bundler3'
  const readable =
    amount !== MAX_AMOUNT
      ? titleAmount(ctx.network, token, amount)
      : decoded.functionName === 'erc20Transfer'
        ? `the whole ${symbol}balance of GeneralAdapter1`
        : `the whole ${symbol}balance of ${initiatorName}`
  // The title carries the action. The addresses go in rows, where the
  // renderers show each one's address-book result.
  const to = partyName(receiver, ctx, 'To')
  if (decoded.functionName === 'erc20Transfer') {
    node.title = `GeneralAdapter1 transfers ${readable} to ${to}.`
    // The Contract row already holds the GeneralAdapter1 address.
    node.rows = [
      { label: 'Token', value: token },
      { label: 'To', value: receiver },
    ]
  } else {
    const repaysLoan =
      sameAddress(receiver, GENERAL_ADAPTER1_ADDRESS) && ctx.flashLoan !== undefined && sameAddress(ctx.flashLoan.token, token)
    // With type(uint256).max, the amount already names the sender's balance.
    const from = amount === MAX_AMOUNT ? '' : ` from ${initiatorName}`
    node.title =
      `GeneralAdapter1 transfers ${readable}${from} to ${to}.` + (repaysLoan ? ' The transfer funds the flash loan repayment.' : '')
    // A To row that repeats the Contract row (GeneralAdapter1) is left out.
    node.rows = [
      { label: 'Token', value: token },
      ...(ctx.initiator ? [{ label: 'From', value: ctx.initiator }] : []),
      ...(sameAddress(receiver, GENERAL_ADAPTER1_ADDRESS) ? [] : [{ label: 'To', value: receiver }]),
    ]
  }
  return withReencode(node, GENERAL_ADAPTER1_ABI, decoded.functionName, decoded.args, call.data)
}

function decodeFlashLoan(
  call: TreeCallInput,
  ctx: TreeContext,
  token: Address,
  assets: bigint,
  callback: Hex,
  args: readonly unknown[]
): DecodedFunction {
  const actualHash = keccak256(callback)
  const node: DecodedFunction = {
    name: 'morphoFlashLoan',
    signature: 'morphoFlashLoan(address,uint256,bytes)',
    parameters: [
      { name: 'token', type: 'address', value: token },
      { name: 'assets', type: 'uint256', value: assets },
      { name: 'data', type: 'bytes', value: callback },
    ],
    explanation:
      `Flash loan of ${describeAmount(ctx.network, token, assets)} from Morpho to GeneralAdapter1 ` +
      `${GENERAL_ADAPTER1_ADDRESS}. Morpho calls GeneralAdapter1 back. GeneralAdapter1 re-enters Bundler3 with ` +
      `the steps below. Morpho takes the same amount back from GeneralAdapter1 after the steps.`,
    riskLevel: 'low',
  }
  placeNode(node, call)
  // The title states the amount. The Token row carries the token address for
  // the address-book check.
  node.rows = [
    { label: 'Token', value: token },
    { label: 'Lender', value: 'Morpho. GeneralAdapter1 repays the flash loan after the steps.' },
  ]
  // The callbackHash must equal keccak256 of the steps. Neither hash is shown:
  // a signer acts only on a mismatch, which is a warning.
  if (call.callbackHash !== undefined && call.callbackHash.toLowerCase() !== actualHash.toLowerCase()) {
    warn(
      node,
      'high',
      `⚠️ The callbackHash of the step does not equal keccak256 of the flash loan steps. Morpho Bundler3 ` +
        `rejects the flash loan steps. The Safe transaction reverts. Ask the proposer for a corrected Safe transaction.`
    )
  }

  const amount = titleAmount(ctx.network, token, assets)
  node.title = `GeneralAdapter1 borrows ${amount} from Morpho as a flash loan.`
  const bundle = decodeCallbackBundle(callback)
  if (!bundle.ok) {
    warn(
      node,
      'high',
      `⚠️ The tool does not decode the flash loan steps: ${bundle.error}. The callback bytes are in the ` +
        `details. Get the flash loan steps decoded before signing.`
    )
  } else {
    node.children = decodeBundlerCalls(bundle.calls, call.path, step => `Flash loan step ${step}`, {
      ...ctx,
      flashLoan: { token, assets },
    })
    const n = bundle.calls.length
    node.title =
      `GeneralAdapter1 borrows ${amount} from Morpho as a flash loan. ` +
      (n === 1
        ? 'The 1 step below executes before the flash loan is repaid.'
        : `The ${n} steps below execute before the flash loan is repaid.`)
    if (bundle.trailing) {
      // The bytes go in a row. The sentence states the count and the action.
      node.trailingCalldata = bundle.trailing
      node.rows = [...(node.rows ?? []), { label: 'Extra callback bytes', value: bundle.trailing }]
      warn(
        node,
        'medium',
        `⚠️ The flash loan callback has ${bundle.extraBytes} ${bundle.extraBytes === 1 ? 'byte' : 'bytes'} after ` +
          `the flash loan steps. The signed hash includes them. Confirm the contract expects them.`
      )
    }
  }

  withReencode(node, GENERAL_ADAPTER1_ABI, 'morphoFlashLoan', args, call.data)
  return liftChildRisk(node)
}
