/**
 * Shared pieces of the decoders that recurse through a call tree: Bundler3,
 * Morpho GeneralAdapter1, an embedded Safe `execTransaction`, the 1inch
 * limit-order fills, the UsdsPsmWrapper and plain ERC-20 calls.
 *
 * Each decoder produces one `DecodedFunction` node per call. A node carries its
 * own target, full calldata, path label, envelope fields, warnings and risk,
 * and the calls it makes as `children`. The dispatcher in `call-tree.ts` picks
 * the decoder for each call. Node decoders reach it only through
 * `TreeContext.decode`, so no node decoder imports the dispatcher.
 *
 * Every node is re-encoded and byte-compared against its own calldata, at every
 * level. See `withReencode`.
 */

import type { Abi, Address, Hex } from 'viem'
import { formatUnits, getAddress } from 'viem'
import { getAddressTag } from '../utils/address-tags.js'
import type { DecodedFunction } from './types.js'
import { applyReencode, checkReencode } from './sky-common.js'
import { CONTRACTS_BY_NETWORK } from '../contracts/index.js'
import { ZERO_ADDRESS } from '../security/constants.js'
import { isPauFrozenTableCaveat } from './pau-common.js'

export { ZERO_ADDRESS }

/** One call to decode, with what its envelope says about it. */
export interface TreeCallInput {
  to: Address
  data: Hex
  /** Position path of this call, numbers only, for example `1.2`. */
  path: string
  /** Where this call sits, in plain words. */
  location?: string
  /** Envelope fields shown on the node. See DecodedFunction.callFields. */
  callFields?: DecodedFunction['callFields']
  /**
   * The Bundler3 `callbackHash` of the envelope, when the call is a Bundler3
   * `Call`. A decoder whose call triggers a callback checks it.
   */
  callbackHash?: Hex
}

/** What a node decoder knows about where it is in the tree. */
export interface TreeContext {
  network: string
  /**
   * The address that sends this call: `msg.sender` at the callee. Bundler3
   * for a call in a Bundler3 bundle. The Safe for a call in a Safe
   * transaction's batch. Undefined at the top level, where the decoder does
   * not know the Safe.
   */
  executor?: Address
  /**
   * The Safe this transaction belongs to, when the caller knows it. Used to
   * tell an embedded `execTransaction` on that Safe from one on any other
   * target, and to check where GeneralAdapter1 sends tokens.
   */
  safe?: Address
  /**
   * The GeneralAdapter1 flash loan whose callback this call runs in, if any.
   * A pull into GeneralAdapter1 is a repayment only inside the callback of a
   * flash loan of the same token and amount.
   */
  flashLoan?: { token: Address; assets: bigint }
  /** The Bundler3 initiator for calls inside a bundle: the account that called multicall. */
  initiator?: Address
  /** Nesting depth. The dispatcher stops at MAX_TREE_DEPTH. */
  depth: number
  /** Decode one nested call. */
  decode: (call: TreeCallInput, ctx: TreeContext) => DecodedFunction
}

/** Deeper than this, a call renders as not decoded. */
export const MAX_TREE_DEPTH = 12


export function sameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase()
}

/** How a message names a call: its path, or "This call" at the top level. */
export function callLabel(call: { path: string }): string {
  return call.path || 'This call'
}

/** The position path of a child call: `1.2` for the second child of `1`, or `2` at the top level. */
export function childPath(parent: string, index: number): string {
  return parent ? `${parent}.${index}` : String(index)
}


/** The full 4-byte selector of a call, or `0x` when there is none. */
export function selectorOf(data: Hex): Hex {
  return (data.length >= 10 ? data.slice(0, 10).toLowerCase() : '0x') as Hex
}

/** A checksummed address, or the input unchanged when it is not one. */
export function checksum(address: string): Address {
  try {
    return getAddress(address)
  } catch {
    return address as Address
  }
}

/**
 * Re-encode a decoded call and byte-compare it against its calldata.
 *
 * Trailing bytes leave the parameters correct. They add a warning, an Extra
 * calldata row, the `trailingCalldata` signal and at least medium risk. A
 * mismatch, or a check that cannot run, means the decoding is not the bytes
 * being signed. The decoding is withheld, and the call is high risk. See
 * `applyReencode`.
 */
export function withReencode(
  fn: DecodedFunction,
  abi: Abi,
  functionName: string,
  args: readonly unknown[],
  data: Hex
): DecodedFunction {
  return applyReencode(fn, checkReencode(abi, functionName, args, data))
}

/** Raise a node's risk to at least `level`. */
export function raiseRisk(fn: DecodedFunction, level: 'low' | 'medium' | 'high'): void {
  const order = { none: 0, low: 1, medium: 2, high: 3 } as const
  if (order[fn.riskLevel ?? 'none'] < order[level]) fn.riskLevel = level
}

/** Add a warning to a node and raise its risk. */
export function warn(fn: DecodedFunction, level: 'low' | 'medium' | 'high', message: string): void {
  fn.warnings = [...(fn.warnings ?? []), message]
  raiseRisk(fn, level)
}

/**
 * A call that is not decoded.
 *
 * High risk, with the target, the selector and the complete calldata. A
 * signer must not sign a call nothing can name.
 */
export function notDecodedNode(call: TreeCallInput, reason: string): DecodedFunction {
  const selector = selectorOf(call.data)
  return {
    name: 'not decoded',
    signature: selector === '0x' ? 'no 4-byte selector' : selector,
    parameters: [],
    explanation:
      `The tool does not decode the call. ${reason}\n\n` +
      `  • Target: ${call.to}\n` +
      `  • Selector: ${selector === '0x' ? 'none' : selector}\n` +
      `  • Calldata: ${call.data}`,
    title: `Not decoded. Selector: ${selector === '0x' ? 'none' : selector}.`,
    warnings: [
      `⚠️ The tool does not decode the call to the address in the Contract row. ${reason} Verify the raw ` +
        `calldata by hand before signing.`,
    ],
    target: call.to,
    rawCalldata: call.data,
    path: call.path,
    ...(call.location ? { location: call.location } : {}),
    callFields: call.callFields,
    riskLevel: 'high',
  }
}

/** Attach the envelope of a call to the node that decodes it. */
export function placeNode(fn: DecodedFunction, call: TreeCallInput): DecodedFunction {
  fn.target = call.to
  fn.rawCalldata = call.data
  fn.path = call.path
  if (call.location) fn.location = call.location
  if (call.callFields && call.callFields.length > 0) fn.callFields = call.callFields
  return fn
}

/**
 * Raise a node to high risk when any child is high risk.
 *
 * Children keep their own warnings. A renderer shows each child's warnings on
 * the child, so they are not copied up.
 */
export function liftChildRisk(fn: DecodedFunction): DecodedFunction {
  if ((fn.children ?? []).some(child => child.riskLevel === 'high')) fn.riskLevel = 'high'
  return fn
}

/** Every node in a list of trees, depth first, parents before children. */
export function flattenTree(nodes: readonly DecodedFunction[] | undefined): DecodedFunction[] {
  const out: DecodedFunction[] = []
  const visit = (node: DecodedFunction): void => {
    out.push(node)
    for (const child of node.children ?? []) visit(child)
  }
  for (const node of nodes ?? []) visit(node)
  return out
}

/**
 * A token the built-in token list holds, with its label and decimals.
 *
 * Read from the network's built-in contract list, never from the address book,
 * so a user label cannot change the symbol an amount is shown in.
 */
export function knownToken(network: string, address: string): { label: string; decimals: number } | null {
  const wanted = address.toLowerCase()
  for (const c of CONTRACTS_BY_NETWORK[network] ?? []) {
    if (c.category !== 'token' || typeof c.decimals !== 'number') continue
    if (c.address.toLowerCase() === wanted) return { label: c.label, decimals: c.decimals }
  }
  return null
}

/**
 * A token amount for display: the scaled amount with its symbol, then the raw
 * integer. The raw integer is the ground truth and is always shown. When the
 * token is not in the built-in token list, only the raw integer is shown.
 */
export function describeAmount(network: string, token: Address, raw: bigint): string {
  const known = knownToken(network, token)
  if (!known) return `${raw.toString()} raw units of token ${token}`
  return `${formatUnits(raw, known.decimals)} ${known.label} (${raw.toString()} raw)`
}

/** Summary lines a top-level decoder adds to the root. They repeat findings, so they are not findings. */
const SUMMARY_PREFIXES = ['⚠️ High-risk entries below:', '⚠️ Entries with bytes after the decoded arguments:']

/**
 * Whether a node carries a finding of its own: a warning, other than a tree
 * summary or the PAU frozen-table note, or bytes after its decoded arguments.
 * A risk level without one of these is not a finding.
 *
 * The PAU frozen-table note states where the function names come from. It is
 * not a finding. The web UI hides it once its live check passes, and the CLI
 * prints it as a plain note.
 */
export function hasOwnFinding(node: DecodedFunction): boolean {
  return ownWarnings(node).length > 0 || node.trailingCalldata !== undefined
}

/**
 * The warnings that state a node's own findings: every warning except a tree
 * summary and the PAU frozen-table note. A review summary quotes these.
 */
export function ownWarnings(node: DecodedFunction): string[] {
  return (node.warnings ?? []).filter(
    w => !SUMMARY_PREFIXES.some(prefix => w.startsWith(prefix)) && !isPauFrozenTableCaveat(w)
  )
}

/**
 * The calls in a decoded tree that carry a finding of their own, by level.
 *
 * A call counts only with a warning or a failed check of its own. A call
 * rated high or medium only because of a call inside it, or only by its risk
 * level, does not count.
 */
export function treeFindings(decoded: { main: DecodedFunction; nested?: DecodedFunction[] } | null | undefined): {
  high: DecodedFunction[]
  medium: DecodedFunction[]
} {
  const high: DecodedFunction[] = []
  const medium: DecodedFunction[] = []
  if (!decoded) return { high, medium }
  for (const node of flattenTree([decoded.main, ...(decoded.nested ?? [])])) {
    if (!hasOwnFinding(node)) continue
    if (node.riskLevel === 'high') high.push(node)
    else if (node.riskLevel === 'medium') medium.push(node)
  }
  return { high, medium }
}

/** The registry symbol of a token, or its full address. */
export function tokenName(network: string, token: Address): string {
  return knownToken(network, token)?.label ?? token
}

/**
 * An amount in readable units with its symbol, for example "250,000 USDC".
 * A token outside the registry shows the raw integer and the token address.
 * The raw integer of a registry token stays in the call's parameters.
 */
export function readableAmount(network: string, token: Address, raw: bigint): string {
  const known = knownToken(network, token)
  if (!known) return `${raw.toString()} raw units of token ${token}`
  const [whole, fraction = ''] = formatUnits(raw, known.decimals).split('.')
  const grouped = BigInt(whole!).toLocaleString('en-US')
  return `${grouped}${fraction ? `.${fraction}` : ''} ${known.label}`
}

/**
 * An amount for a title. Like `readableAmount`, but a token outside the
 * registry does not put its address in the sentence. The address goes in a
 * row.
 */
export function titleAmount(network: string, token: Address, raw: bigint): string {
  if (!knownToken(network, token)) return `${raw.toString()} raw units of a token outside the token list`
  return readableAmount(network, token, raw)
}

/**
 * The built-in registry label of a contract, for a title. Undefined for an
 * address outside the registry. A title never carries a hex address: the
 * address goes in a labeled row, where the renderers show its address-book
 * result.
 */
export function contractName(address: string, network = 'ethereum'): string | undefined {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) return undefined
  if (address.toLowerCase() === ZERO_ADDRESS) return undefined
  const wanted = address.toLowerCase()
  const registered = (CONTRACTS_BY_NETWORK[network] ?? []).find(c => c.address.toLowerCase() === wanted)
  if (registered) return registered.label
  const tag = getAddressTag(address as Address)
  if (!tag || tag.source === 'address-book') return undefined
  return tag.label
}

/** Names that titles use for contracts whose registry label is longer. */
const SHORT_NAMES: Record<string, string> = {
  '0x4a6c312ec70e8747a587ee860a0353cd42be0ae0': 'GeneralAdapter1',
}

/**
 * How a sentence names an account. "the Safe" for the Safe under review, the
 * registry name of a known contract, or a pointer to the row that holds the
 * full address. A sentence never carries a hex address.
 */
export function partyName(address: string | undefined, ctx: { safe?: Address; network?: string }, row: string): string {
  if (address && ctx.safe && sameAddress(address, ctx.safe)) return 'the Safe'
  if (address && SHORT_NAMES[address.toLowerCase()]) return SHORT_NAMES[address.toLowerCase()]!
  const name = address ? contractName(address, ctx.network) : undefined
  return name ?? `the address in the ${row} row`
}

/** A Sender row, when the subject of a sentence points to it. */
export function senderRows(ctx: { safe?: Address; executor?: Address; network?: string }): Array<{ label: string; value: string }> {
  return ctx.executor && actorName(ctx).startsWith('The address in') ? [{ label: 'Sender', value: ctx.executor }] : []
}

/** The subject of a sentence about a call: the account that sends it, capitalized. */
export function actorName(ctx: { safe?: Address; executor?: Address; network?: string }): string {
  if (!ctx.executor) return 'The sender'
  const name = partyName(ctx.executor, ctx, 'Sender')
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/**
 * Where a call sits, in plain words, for display. `batch` names a top-level
 * MultiSend entry the tree was decoded from, for example "Call 2".
 */
export function callLocation(node: { location?: string }, batch?: string): string {
  if (!batch) return node.location ?? 'Safe transaction'
  if (!node.location) return batch
  return `${batch}, ${node.location.charAt(0).toLowerCase()}${node.location.slice(1)}`
}
