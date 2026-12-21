/**
 * A Safe `execTransaction` that appears inside a decoded call, whatever its
 * target.
 *
 * The signers of the outer transaction do not sign this one. Its own owners
 * signed it, and the signatures travel in its calldata. This node decodes all
 * ten parameters and recurses into its data through MultiSend decoding.
 *
 * ABI from `contracts/GnosisSafe.sol:GnosisSafe` v1.3.0, verified on Sourcify
 * (exact match). `Enum.Operation` encodes as `uint8`. The signature layout is
 * the same in v1.4.1. See MORPHO-1INCH.md.
 */

import type { Address, Hex } from 'viem'
import { decodeFunctionData, encodeFunctionData, encodePacked, parseAbi } from 'viem'
import type { DecodedFunction } from './types.js'
import { decodeMultiSend } from '../security/multisend-decoder.js'
import { isTrustedForDelegateCall } from '../security/delegate-call.js'
import { MULTISEND_CALL_ONLY } from '../security/constants.js'
import { resolveHopeInBatch } from './lockstake-engine.js'
import {
  checksum,
  liftChildRisk,
  notDecodedNode,
  placeNode,
  selectorOf,
  warn,
  withReencode,
  ZERO_ADDRESS,
  sameAddress,
  type TreeCallInput,
  type TreeContext,
  childPath,
  actorName,
  senderRows,
} from './tree-common.js'

export const SAFE_EXEC_TRANSACTION_ABI = parseAbi([
  'function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures) payable returns (bool success)',
])

/** `execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)`. */
export const SAFE_EXEC_TRANSACTION_SELECTOR = '0x6a761202'

const MULTISEND_ABI = parseAbi(['function multiSend(bytes transactions) payable'])

/** `multiSend(bytes)`. */
export const MULTISEND_SELECTOR = '0x8d80ff0a'

/** The ten signed parameters of an embedded `execTransaction`. */
export interface EmbeddedSafeTransaction {
  to: Address
  value: bigint
  data: Hex
  operation: number
  safeTxGas: bigint
  baseGas: bigint
  gasPrice: bigint
  gasToken: Address
  refundReceiver: Address
  signatures: Hex
}

/** Decode `execTransaction` calldata, or null when it is not one. */
export function decodeExecTransaction(data: Hex): EmbeddedSafeTransaction | null {
  try {
    const { args } = decodeFunctionData({ abi: SAFE_EXEC_TRANSACTION_ABI, data })
    const [to, value, inner, operation, safeTxGas, baseGas, gasPrice, gasToken, refundReceiver, signatures] = args
    return { to, value, data: inner, operation, safeTxGas, baseGas, gasPrice, gasToken, refundReceiver, signatures }
  } catch {
    return null
  }
}

/** One MultiSend entry, as parsed and proven against its packed bytes. */
export interface MultiSendEntry {
  operation: number
  to: Address
  value: bigint
  data: Hex
}

/**
 * Parse `multiSend(bytes)` calldata strictly.
 *
 * The entries are re-packed and compared byte for byte with the packed
 * `transactions` argument, so a short or malformed entry cannot hide bytes.
 * Returns the entries, or an error that says what does not match.
 */
export function parseMultiSendStrict(
  data: Hex
): { ok: true; entries: MultiSendEntry[]; transactions: Hex; trailing?: Hex } | { ok: false; error: string } {
  let transactions: Hex
  try {
    const decoded = decodeFunctionData({ abi: MULTISEND_ABI, data })
    transactions = decoded.args[0]
  } catch (error) {
    return { ok: false, error: `not a multiSend(bytes) call: ${error instanceof Error ? error.message : String(error)}` }
  }
  const parsed = decodeMultiSend(data)
  if (!parsed) return { ok: false, error: 'the packed transactions do not parse' }
  const entries = parsed.map(entry => ({
    operation: entry.operation,
    to: checksum(entry.to),
    value: entry.value,
    data: entry.data,
  }))
  let repacked: Hex
  try {
    repacked = entries.length
      ? (`0x${entries
          .map(entry =>
            encodePacked(
              ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
              [entry.operation, entry.to, entry.value, BigInt((entry.data.length - 2) / 2), entry.data]
            ).slice(2)
          )
          .join('')}` as Hex)
      : '0x'
  } catch (error) {
    return { ok: false, error: `the entries do not re-pack: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (repacked.toLowerCase() !== transactions.toLowerCase()) {
    return {
      ok: false,
      error: `re-packing the ${entries.length} parsed entries gives ${repacked}, and the packed transactions are ${transactions}`,
    }
  }
  // The multiSend calldata itself must re-encode byte for byte. Bytes after
  // the encoded argument, or a non-standard encoding, come back as `trailing`.
  const reencoded = encodeFunctionData({ abi: MULTISEND_ABI, functionName: 'multiSend', args: [transactions] })
  if (reencoded.toLowerCase() !== data.toLowerCase()) {
    const trailing = data.toLowerCase().startsWith(reencoded.toLowerCase())
      ? (`0x${data.slice(reencoded.length)}` as Hex)
      : data
    return { ok: true, entries, transactions, trailing }
  }
  return { ok: true, entries, transactions }
}

/**
 * The title of an embedded Safe transaction on this Safe. `nonce` is the
 * nonce it executes at, when the caller knows it. `calls` is the number of
 * calls in it, or null when its batch does not parse. `signed` says whether
 * the signatures argument is non-empty.
 */
export function embeddedSafeTransactionTitle(nonce: string | undefined, calls: number | null, signed: boolean): string {
  const at = nonce === undefined ? '' : ` at nonce ${nonce}`
  const count = calls === null ? undefined : `${calls} call${calls === 1 ? '' : 's'}`
  if (!signed) {
    return `${EMBEDDED_TITLE_START}${at}${count ? `, with ${count}` : ''}. The embedded Safe transaction does not include signatures.`
  }
  return `${EMBEDDED_TITLE_START}${at}, with ${count ? `${count} and ` : ''}its signatures.`
}

/** The start of every embedded Safe transaction title. The nonce follows it when known. */
export const EMBEDDED_TITLE_START = 'The Safe executes an embedded Safe transaction'

/** Decode an embedded `execTransaction` as a tree node. */
export function decodeSafeExecNode(call: TreeCallInput, ctx: TreeContext): DecodedFunction {
  let decoded: ReturnType<typeof decodeFunctionData<typeof SAFE_EXEC_TRANSACTION_ABI>>
  try {
    decoded = decodeFunctionData({ abi: SAFE_EXEC_TRANSACTION_ABI, data: call.data })
  } catch (error) {
    return notDecodedNode(
      call,
      'The calldata has the execTransaction selector. The calldata does not decode as execTransaction.'
    )
  }
  const [to, value, data, operation, safeTxGas, baseGas, gasPrice, gasToken, refundReceiver, signatures] =
    decoded.args
  const safe = call.to
  const target = call.to
  const isOuterSafe = ctx.safe !== undefined && sameAddress(target, ctx.safe)

  const node: DecodedFunction = {
    name: isOuterSafe ? 'execTransaction' : 'execTransaction (target not verified to be a Safe)',
    signature: 'execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)',
    parameters: [
      { name: 'to', type: 'address', value: to },
      { name: 'value', type: 'uint256', value },
      { name: 'data', type: 'bytes', value: data },
      { name: 'operation', type: 'uint8', value: BigInt(operation) },
      { name: 'safeTxGas', type: 'uint256', value: safeTxGas },
      { name: 'baseGas', type: 'uint256', value: baseGas },
      { name: 'gasPrice', type: 'uint256', value: gasPrice },
      { name: 'gasToken', type: 'address', value: gasToken },
      { name: 'refundReceiver', type: 'address', value: refundReceiver },
      { name: 'signatures', type: 'bytes', value: signatures },
    ],
    explanation:
      (isOuterSafe
        ? `Executes a Safe transaction on this Safe ${safe}. The calldata carries the owners' signatures. ` +
          `The Safe checks the signatures against its owners. The Safe executes the transaction at its current nonce.\n\n`
        : `Calls execTransaction on ${target}. This tool does not verify that ${target} is a Safe. This tool does ` +
          `not verify that ${target} checks the signatures or executes the calls below.\n\n`) +
      `  • To: ${to}\n` +
      `  • Operation: ${operation === 0 ? '0 (call)' : operation === 1 ? '1 (delegatecall)' : `${operation} (not valid)`}\n` +
      `  • Signatures: ${(signatures.length - 2) / 2} bytes`,
    riskLevel: 'low',
  }
  placeNode(node, call)
  const isBatch = selectorOf(data) === MULTISEND_SELECTOR && operation === 1
  node.title = isOuterSafe
    ? embeddedSafeTransactionTitle(undefined, isBatch ? null : 1, signatures.length > 2)
    : `${actorName(ctx)} calls execTransaction on the address in the Target row. The address is not the Safe.`
  // The title carries the action. Each address goes in a row, where the
  // renderers show its address-book result. Facts a signer does not act on go
  // in the details.
  node.rows = isOuterSafe ? [] : [{ label: 'Target', value: target }, ...senderRows(ctx)]
  node.detailRows = []
  if (isBatch) {
    node.rows.push({ label: 'Batch contract', value: to })
    node.detailRows.push({ label: 'Operation', value: 'delegatecall' })
  } else {
    node.rows.push({ label: 'Call to', value: to })
    if (operation === 0) node.detailRows.push({ label: 'Operation', value: 'call' })
    else
      node.rows.push({
        label: 'Operation',
        value: operation === 1 ? 'delegatecall' : `${operation}. A Safe rejects this operation. The transaction reverts.`,
      })
  }
  if (value !== 0n) node.rows.push({ label: 'ETH sent', value: `${value.toString()} wei` })
  else node.detailRows.push({ label: 'ETH sent', value: '0 wei' })

  // Gas refund fields. Any non-zero value lets the executor take a refund
  // from the Safe.
  const refund: string[] = []
  if (safeTxGas !== 0n) refund.push(`safeTxGas is ${safeTxGas.toString()}`)
  if (baseGas !== 0n) refund.push(`baseGas is ${baseGas.toString()}`)
  if (gasPrice !== 0n) refund.push(`gasPrice is ${gasPrice.toString()}`)
  if (gasToken.toLowerCase() !== ZERO_ADDRESS) refund.push(`gasToken is ${gasToken}`)
  if (refundReceiver.toLowerCase() !== ZERO_ADDRESS) refund.push(`refundReceiver is ${refundReceiver}`)
  if (refund.length === 0) node.detailRows.push({ label: 'Gas refund', value: 'none' })
  else node.rows.push({ label: 'Gas refund', value: refund.join(', ') })
  if (refund.length > 0) {
    warn(
      node,
      'high',
      `⚠️ The embedded Safe transaction pays a gas refund from the Safe. The Gas refund row lists the fields. ` +
        `Ask the proposer for the reason before signing.`
    )
  }
  if (operation === 1 && !isTrustedForDelegateCall(to)) {
    warn(
      node,
      'high',
      `⚠️ The embedded Safe transaction delegatecalls the address in the ${isBatch ? 'Batch contract' : 'Call to'} ` +
        `row. The address is not a known Safe library. A delegatecall gives the address full control of the Safe. ` +
        `Check the address before signing.`
    )
  }

  // The calls the embedded transaction makes. They are sent by the Safe.
  const childCtx: TreeContext = { ...ctx, executor: safe, depth: ctx.depth + 1 }
  if (isBatch) {
    const callOnly = MULTISEND_CALL_ONLY.some(address => sameAddress(address, to))
    const parsed = parseMultiSendStrict(data)
    if (!parsed.ok) {
      warn(node, 'high', `⚠️ The tool does not decode the calls of the embedded Safe transaction: ${parsed.error}. Get the calls decoded before signing.`)
    } else {
      node.title = isOuterSafe ? embeddedSafeTransactionTitle(undefined, parsed.entries.length, signatures.length > 2) : node.title
      if (parsed.trailing) {
        // Bytes after the multiSend argument, or a multiSend calldata that is
        // not a standard encoding, in which case `trailing` is the whole
        // calldata. The bytes go in a row, never in the sentence.
        node.trailingCalldata = parsed.trailing
        const extra = parsed.trailing.toLowerCase() !== data.toLowerCase()
        if (extra) {
          const count = (parsed.trailing.length - 2) / 2
          node.rows = [...(node.rows ?? []), { label: 'Extra multiSend bytes', value: parsed.trailing }]
          warn(
            node,
            'medium',
            `⚠️ The multiSend calldata of the embedded Safe transaction has ${count} ${count === 1 ? 'byte' : 'bytes'} ` +
              `after its calls. The signed hash includes them. Confirm the contract expects them.`
          )
        } else {
          node.rows = [...(node.rows ?? []), { label: 'multiSend calldata', value: parsed.trailing }]
          warn(
            node,
            'medium',
            '⚠️ The multiSend calldata of the embedded Safe transaction is malformed. Ask the proposer for the reason before signing.'
          )
        }
      }
      node.children = parsed.entries.map((entry, i) => {
        const path = childPath(call.path, i + 1)
        const child = ctx.decode(
          {
            to: entry.to,
            data: entry.data,
            path,
            location: `Embedded Safe transaction, call ${i + 1}`,
            callFields: [
              { name: 'operation', type: 'uint8', value: BigInt(entry.operation) },
              { name: 'value', type: 'uint256', value: entry.value },
            ],
          },
          childCtx
        )
        // What a delegatecall entry does depends on the batch contract.
        // MultiSendCallOnly rejects it. The regular MultiSend, or an unknown
        // contract, runs it with full control of the Safe.
        if (entry.operation !== 0) {
          if (callOnly) {
            child.rows = [
              ...(child.rows ?? []),
              { label: 'Operation', value: 'delegatecall. MultiSendCallOnly rejects delegatecall entries. The transaction reverts.' },
            ]
          } else if (entry.operation === 1 && !isTrustedForDelegateCall(entry.to)) {
            warn(
              child,
              'high',
              `⚠️ The call is a delegatecall to the address in the Contract row. The address is not a known Safe ` +
                `library. A delegatecall gives the address full control of the Safe. Check the address before signing.`
            )
          } else if (entry.operation > 1) {
            child.rows = [
              ...(child.rows ?? []),
              { label: 'Operation', value: `${entry.operation}. The batch contract rejects this operation. The transaction reverts.` },
            ]
          }
        }
        if (entry.value !== 0n) child.rows = [...(child.rows ?? []), { label: 'ETH sent', value: `${entry.value.toString()} wei` }]
        return child
      })
      resolveHopeInBatch(node.children.map(child => ({ to: child.target, node: child })))
      withReencode(node, SAFE_EXEC_TRANSACTION_ABI, 'execTransaction', decoded.args, call.data)
      return liftChildRisk(node)
    }
  } else if (data.length > 2) {
    node.children = [
      ctx.decode(
        {
          to,
          data,
          path: childPath(call.path, 1),
          location: 'Embedded Safe transaction, call 1',
          callFields: [
            { name: 'operation', type: 'uint8', value: BigInt(operation) },
            { name: 'value', type: 'uint256', value },
          ],
        },
        childCtx
      ),
    ]
  }

  withReencode(node, SAFE_EXEC_TRANSACTION_ABI, 'execTransaction', decoded.args, call.data)
  return liftChildRisk(node)
}
