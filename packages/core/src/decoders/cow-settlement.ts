/**
 * CoW Protocol GPv2Settlement: `setPreSignature(bytes,bool)` and
 * `invalidateOrder(bytes)`, on Ethereum mainnet, Base and Sepolia.
 *
 * ABI, orderUid layout, EIP-712 domain and order type are transcribed from
 * `src/contracts/GPv2Settlement.sol:GPv2Settlement`, verified on Sourcify on
 * each chain. See COW.md.
 *
 * Two steps:
 *
 * 1. `decodeCowSettlementNode` decodes the call and parses the orderUid
 *    strictly: 56 bytes, the order digest (32), the owner (20) and validTo
 *    (uint32, 4). Any other length is not decoded. The node records a
 *    `cowOrder` claim.
 * 2. `resolveCowOrders` reads the order from the CoW API for the network,
 *    recomputes its EIP-712 digest through the typed-data registry, and
 *    compares the digest, the owner and validTo with the uid. It shows the
 *    order fields only when all three match.
 *
 * The order's tokens, amounts and receiver are not in the transaction. The
 * CoW API is the only source of them, and the digest in the uid is what pins
 * them.
 */

import type { Address, Hex } from 'viem'
import { decodeFunctionData, formatUnits, getAddress, hexToNumber, isHex, parseAbi, size, slice } from 'viem'
import type { CowOrderClaim, DecodedFunction } from './types.js'
import { COW_ORDER_FORMAT_ID, typedDataDigest } from './typed-data.js'
import { humanDate } from './oneinch-router.js'
import { getNetwork } from '../api/networks.js'
import {
  ZERO_ADDRESS,
  actorName,
  checksum,
  flattenTree,
  notDecodedNode,
  placeNode,
  raiseRisk,
  readableAmount,
  sameAddress,
  selectorOf,
  senderRows,
  titleAmount,
  warn,
  withReencode,
  type TreeCallInput,
  type TreeContext,
} from './tree-common.js'

/** GPv2Settlement. The same address on every network below. */
export const GPV2_SETTLEMENT_ADDRESS: Address = '0x9008D19f58AAbD9eD0D60971565AA8510560ab41'

/**
 * The networks this tool decodes GPv2Settlement on, by this tool's network
 * name: the CoW API base URL and the CoW Explorer base URL for each.
 */
export const COW_NETWORKS: Readonly<Record<string, { api: string; explorer: string }>> = {
  ethereum: { api: 'https://api.cow.fi/mainnet', explorer: 'https://explorer.cow.fi' },
  base: { api: 'https://api.cow.fi/base', explorer: 'https://explorer.cow.fi/base' },
  sepolia: { api: 'https://api.cow.fi/sepolia', explorer: 'https://explorer.cow.fi/sepolia' },
}

/** The address CoW Protocol uses for the chain's native ETH as a buy token. */
export const COW_NATIVE_ETH: Address = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'

/** `GPv2Order.UID_LENGTH`. */
export const COW_ORDER_UID_LENGTH = 56

export const GPV2_SETTLEMENT_ABI = parseAbi([
  'function setPreSignature(bytes orderUid, bool signed)',
  'function invalidateOrder(bytes orderUid)',
])

/** `setPreSignature(bytes,bool)`. */
export const SET_PRE_SIGNATURE_SELECTOR = '0xec6cb13f'
/** `invalidateOrder(bytes)`. */
export const INVALIDATE_ORDER_SELECTOR = '0x15337bc0'

/** How long a CoW API request may take before it counts as failed. */
const COW_API_TIMEOUT_MS = 10_000

/** True for GPv2Settlement on a network in COW_NETWORKS. */
export function isCowSettlement(to: string, network: string): boolean {
  return sameAddress(to, GPV2_SETTLEMENT_ADDRESS) && Object.prototype.hasOwnProperty.call(COW_NETWORKS, network)
}

/** The three fields packed in an orderUid. */
export interface OrderUidParts {
  digest: Hex
  owner: Address
  validTo: number
}

/**
 * Split an orderUid as `GPv2Order.extractOrderUidParams` does. Null for any
 * length other than 56 bytes: GPv2Settlement reverts on such a uid.
 */
export function parseOrderUid(uid: Hex): OrderUidParts | null {
  if (!isHex(uid, { strict: true }) || size(uid) !== COW_ORDER_UID_LENGTH) return null
  return {
    digest: slice(uid, 0, 32),
    owner: getAddress(slice(uid, 32, 52)),
    validTo: hexToNumber(slice(uid, 52, 56)),
  }
}

/** The CoW Explorer page of an order, with the uid in full. */
export function cowExplorerUrl(network: string, uid: Hex): string {
  return `${COW_NETWORKS[network]!.explorer}/orders/${uid}`
}

/** The CoW API URL of an order, with the uid in full. */
export function cowOrderApiUrl(network: string, uid: Hex): string {
  return `${COW_NETWORKS[network]!.api}/api/v1/orders/${uid}`
}

/**
 * GPv2Settlement transfers native ETH only to the receiver of a buy token
 * with an erc20 buy token balance (GPv2Transfer.sol lines 51 to 54, 106 to
 * 109 and 153 to 156, and GPv2Trade.sol lines 119 to 123).
 */
function isNativeEthBuy(order: CowApiOrder): boolean {
  return sameAddress(order.buyToken, COW_NATIVE_ETH) && order.buyTokenBalance === 'erc20'
}

/** True when the order uses the ETH address in a place GPv2Settlement does not settle. */
function usesEthAddressElsewhere(order: CowApiOrder): boolean {
  return sameAddress(order.sellToken, COW_NATIVE_ETH) || (sameAddress(order.buyToken, COW_NATIVE_ETH) && !isNativeEthBuy(order))
}

/** An amount in readable units. `nativeEth` reads the ETH address as "ETH". */
function amount(network: string, token: Address, raw: bigint, forTitle: boolean, nativeEth = false): string {
  if (nativeEth && sameAddress(token, COW_NATIVE_ETH)) {
    const [whole, fraction = ''] = formatUnits(raw, 18).split('.')
    return `${BigInt(whole!).toLocaleString('en-US')}${fraction ? `.${fraction}` : ''} ETH`
  }
  return forTitle ? titleAmount(network, token, raw) : readableAmount(network, token, raw)
}

function baseTitle(action: CowOrderClaim['action'], actor: string, reverts: boolean): string {
  if (reverts) {
    const fn = action === 'invalidate' ? 'invalidateOrder' : 'setPreSignature'
    return `${actor} calls ${fn} for a CoW Protocol order owned by another address. The call reverts.`
  }
  if (action === 'presign') return `${actor} pre-signs a CoW Protocol order.`
  if (action === 'unsign') return `${actor} removes its pre-signature from a CoW Protocol order.`
  return `${actor} cancels a CoW Protocol order: GPv2Settlement marks the order as filled and does not settle it.`
}

/** Decode a call to GPv2Settlement as a tree node. */
export function decodeCowSettlementNode(call: TreeCallInput, ctx: TreeContext): DecodedFunction {
  const selector = selectorOf(call.data)
  if (selector !== SET_PRE_SIGNATURE_SELECTOR && selector !== INVALIDATE_ORDER_SELECTOR) {
    return notDecodedNode(
      call,
      `The tool decodes only setPreSignature and invalidateOrder on GPv2Settlement. The selector is ${selector}.`
    )
  }

  let decoded: ReturnType<typeof decodeFunctionData<typeof GPV2_SETTLEMENT_ABI>>
  try {
    decoded = decodeFunctionData({ abi: GPV2_SETTLEMENT_ABI, data: call.data })
  } catch {
    return notDecodedNode(call, 'The calldata does not decode against the GPv2Settlement ABI.')
  }

  const uid = decoded.args[0]
  const parts = parseOrderUid(uid)
  if (!parts) {
    return notDecodedNode(
      call,
      `The orderUid is ${size(uid)} bytes. A CoW Protocol orderUid is ${COW_ORDER_UID_LENGTH} bytes. GPv2Settlement rejects the call.`
    )
  }

  const action: CowOrderClaim['action'] =
    decoded.functionName === 'invalidateOrder' ? 'invalidate' : decoded.args[1] ? 'presign' : 'unsign'
  const actor = actorName(ctx)
  const ownerIsSender = !!ctx.executor && sameAddress(ctx.executor, parts.owner)

  const parameters: DecodedFunction['parameters'] = [{ name: 'orderUid', type: 'bytes', value: uid }]
  if (decoded.functionName === 'setPreSignature') parameters.push({ name: 'signed', type: 'bool', value: decoded.args[1] })
  parameters.push(
    { name: 'order digest (orderUid bytes 0 to 31)', type: 'bytes32', value: parts.digest },
    { name: 'owner (orderUid bytes 32 to 51)', type: 'address', value: parts.owner },
    { name: 'validTo (orderUid bytes 52 to 55)', type: 'uint32', value: BigInt(parts.validTo) }
  )

  const explanation =
    action === 'invalidate'
      ? 'invalidateOrder sets the filled amount of the order to the maximum uint256. GPv2Settlement rejects ' +
        'every later trade of the order. setPreSignature does not undo it. GPv2Settlement requires the sender to be the ' +
        'owner in the orderUid.'
      : action === 'presign'
        ? 'setPreSignature with signed = true records a pre-signature for the order. A solver can settle the order ' +
          'with the presign signing scheme until validTo. GPv2Settlement requires the sender to be the owner in the ' +
          'orderUid.'
        : 'setPreSignature with signed = false clears the pre-signature of the order. GPv2Settlement does not settle ' +
          'a presign order without it. GPv2Settlement requires the sender to be the owner in the orderUid.'

  const node: DecodedFunction = {
    name: decoded.functionName,
    signature: decoded.functionName === 'setPreSignature' ? 'setPreSignature(bytes,bool)' : 'invalidateOrder(bytes)',
    parameters,
    explanation,
    riskLevel: 'low',
  }
  placeNode(node, call)

  const now = Math.floor(Date.now() / 1000)
  const validUntil =
    humanDate(BigInt(parts.validTo)) +
    (parts.validTo < now ? '. The date has passed. GPv2Settlement does not settle the order after this date.' : '')
  const rows: Array<{ label: string; value: string }> = [
    { label: 'Valid until', value: validUntil },
    { label: 'Owner', value: parts.owner },
  ]
  // GPv2Signing.sol line 82 and GPv2Settlement.sol line 253.
  const reverts = !!ctx.executor && !ownerIsSender
  if (reverts) {
    rows.push({
      label: 'Revert reason',
      value:
        action === 'invalidate'
          ? 'GPv2Settlement accepts invalidateOrder only from the order owner.'
          : 'GPv2Settlement accepts setPreSignature only from the order owner.',
    })
  }
  rows.push(...senderRows(ctx))
  // A signer opens the order in CoW Explorer. The digest stays in the details.
  rows.push({ label: 'CoW Explorer', value: cowExplorerUrl(ctx.network, uid) })

  node.title = baseTitle(action, actor, reverts)
  node.rows = rows
  node.detailRows = [{ label: 'Order digest', value: parts.digest }]
  node.cowOrder = {
    action,
    uid,
    digest: parts.digest,
    owner: parts.owner,
    validTo: parts.validTo,
    settlement: checksum(call.to),
    actor,
    ownerIsSender,
    reverts,
    baseRows: rows,
  }
  return withReencode(node, GPV2_SETTLEMENT_ABI, decoded.functionName, decoded.args, call.data)
}

/** An order as the CoW API serves it, after strict parsing. */
export interface CowApiOrder {
  owner: Address
  sellToken: Address
  buyToken: Address
  /** The zero address when the API gives null or zero: the owner receives. */
  receiver: Address
  sellAmount: bigint
  buyAmount: bigint
  validTo: number
  appData: Hex
  feeAmount: bigint
  kind: 'sell' | 'buy'
  partiallyFillable: boolean
  sellTokenBalance: 'erc20' | 'external' | 'internal'
  buyTokenBalance: 'erc20' | 'external' | 'internal'
}

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/
const UINT_RE = /^(0|[1-9][0-9]*)$/
const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/
const UINT256_MAX = (1n << 256n) - 1n
const BALANCES = ['erc20', 'external', 'internal'] as const

/** Parse a CoW API order response. Returns the order, or the name of the first field that does not parse. */
export function parseCowApiOrder(body: unknown): { order: CowApiOrder } | { error: string } {
  if (typeof body !== 'object' || body === null) return { error: 'the response is not a JSON object' }
  const o = body as Record<string, unknown>
  const address = (key: string): Address | null =>
    typeof o[key] === 'string' && ADDRESS_RE.test(o[key] as string) ? getAddress(o[key] as string) : null
  const uint = (key: string): bigint | null => {
    const value = o[key]
    if (typeof value !== 'string' || !UINT_RE.test(value)) return null
    const n = BigInt(value)
    return n <= UINT256_MAX ? n : null
  }

  const owner = address('owner')
  if (!owner) return { error: 'field owner' }
  const sellToken = address('sellToken')
  if (!sellToken) return { error: 'field sellToken' }
  const buyToken = address('buyToken')
  if (!buyToken) return { error: 'field buyToken' }
  let receiver: Address
  if (o.receiver === null || o.receiver === undefined) receiver = ZERO_ADDRESS as Address
  else {
    const r = address('receiver')
    if (!r) return { error: 'field receiver' }
    receiver = r
  }
  const sellAmount = uint('sellAmount')
  if (sellAmount === null) return { error: 'field sellAmount' }
  const buyAmount = uint('buyAmount')
  if (buyAmount === null) return { error: 'field buyAmount' }
  const feeAmount = uint('feeAmount')
  if (feeAmount === null) return { error: 'field feeAmount' }
  const validTo = o.validTo
  if (typeof validTo !== 'number' || !Number.isInteger(validTo) || validTo < 0 || validTo > 0xffffffff) {
    return { error: 'field validTo' }
  }
  if (typeof o.appData !== 'string' || !BYTES32_RE.test(o.appData)) return { error: 'field appData' }
  if (o.kind !== 'sell' && o.kind !== 'buy') return { error: 'field kind' }
  if (typeof o.partiallyFillable !== 'boolean') return { error: 'field partiallyFillable' }
  const sellTokenBalance = BALANCES.find(b => b === o.sellTokenBalance)
  if (!sellTokenBalance) return { error: 'field sellTokenBalance' }
  const buyTokenBalance = BALANCES.find(b => b === o.buyTokenBalance)
  if (!buyTokenBalance) return { error: 'field buyTokenBalance' }

  return {
    order: {
      owner,
      sellToken,
      buyToken,
      receiver,
      sellAmount,
      buyAmount,
      validTo,
      appData: o.appData.toLowerCase() as Hex,
      feeAmount,
      kind: o.kind,
      partiallyFillable: o.partiallyFillable,
      sellTokenBalance,
      buyTokenBalance,
    },
  }
}

/** The EIP-712 digest of a CoW order, as `GPv2Order.hash` computes it. */
export function cowOrderDigest(order: CowApiOrder, chainId: number, settlement: Address = GPV2_SETTLEMENT_ADDRESS): Hex {
  return typedDataDigest(
    COW_ORDER_FORMAT_ID,
    { chainId, verifyingContract: settlement },
    {
      sellToken: order.sellToken,
      buyToken: order.buyToken,
      receiver: order.receiver,
      sellAmount: order.sellAmount,
      buyAmount: order.buyAmount,
      validTo: order.validTo,
      appData: order.appData,
      feeAmount: order.feeAmount,
      kind: order.kind,
      partiallyFillable: order.partiallyFillable,
      sellTokenBalance: order.sellTokenBalance,
      buyTokenBalance: order.buyTokenBalance,
    }
  )
}

export type CowOrderLookup =
  /** The order fields hash to the uid digest, and the owner and validTo match the uid. */
  | { status: 'verified'; order: CowApiOrder }
  /** The request failed, the order is not found, or the response is not an order. */
  | { status: 'unavailable'; reason: string }
  /** The API returned an order that does not match the uid. */
  | { status: 'mismatch'; reason: string }

export interface CowLookupOptions {
  /** The fetch to use. Defaults to the global fetch. Tests pass a stub. */
  fetch?: typeof fetch
  signal?: AbortSignal
}

/** Read an order from the CoW API and verify it against the uid. */
export async function lookupCowOrder(claim: CowOrderClaim, network: string, options: CowLookupOptions = {}): Promise<CowOrderLookup> {
  let chainId: number
  try {
    chainId = getNetwork(network).chainId
  } catch {
    return { status: 'unavailable', reason: `the network ${network} is not supported` }
  }
  if (!COW_NETWORKS[network]) return { status: 'unavailable', reason: `the CoW API does not serve the network ${network}` }

  const doFetch = options.fetch ?? globalThis.fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), COW_API_TIMEOUT_MS)
  const onAbort = () => controller.abort()
  options.signal?.addEventListener('abort', onAbort)
  let body: unknown
  try {
    const response = await doFetch(cowOrderApiUrl(network, claim.uid), {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    })
    if (response.status === 404) return { status: 'unavailable', reason: 'the CoW API answered 404: the order is not found' }
    if (!response.ok) return { status: 'unavailable', reason: `the CoW API answered HTTP ${response.status}` }
    body = await response.json()
  } catch (error) {
    return { status: 'unavailable', reason: `the request failed: ${error instanceof Error ? error.message : String(error)}` }
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', onAbort)
  }

  const parsed = parseCowApiOrder(body)
  if ('error' in parsed) return { status: 'unavailable', reason: `the response is not a valid order: ${parsed.error}` }
  const order = parsed.order

  const differences: string[] = []
  if (!sameAddress(order.owner, claim.owner)) differences.push(`owner ${order.owner}`)
  if (order.validTo !== claim.validTo) differences.push(`validTo ${order.validTo}`)
  let digest: Hex
  try {
    digest = cowOrderDigest(order, chainId, claim.settlement)
  } catch (error) {
    return { status: 'unavailable', reason: `the order does not hash: ${error instanceof Error ? error.message : String(error)}` }
  }
  if (digest.toLowerCase() !== claim.digest.toLowerCase()) differences.push(`order digest ${digest}`)
  if (differences.length > 0) {
    return { status: 'mismatch', reason: `the API order has ${differences.join(', ')}` }
  }
  return { status: 'verified', order }
}

/** The title clause and the amount rows of a verified order. Every limit is stated as the contract applies it. */
function tradeTerms(order: CowApiOrder, network: string): { clause: string; rows: Array<{ label: string; value: string }> } {
  const eth = isNativeEthBuy(order)
  const sellT = amount(network, order.sellToken, order.sellAmount, true)
  const buyT = amount(network, order.buyToken, order.buyAmount, true, eth)
  const sellR = amount(network, order.sellToken, order.sellAmount, false)
  const buyR = amount(network, order.buyToken, order.buyAmount, false, eth)
  const partial = order.partiallyFillable
  // GPv2Settlement adds the fee to the sell amount it transfers. A partial
  // fill pays the same share of the fee as of the amount.
  const fee = order.feeAmount === 0n ? '' : ` plus a fee of ${partial ? 'at most ' : ''}${amount(network, order.sellToken, order.feeAmount, true)}`
  const feeRows =
    order.feeAmount === 0n
      ? []
      : [
          {
            label: 'Fee',
            value: `${partial ? 'at most ' : ''}${amount(network, order.sellToken, order.feeAmount, false)}, in addition to the sell amount`,
          },
        ]

  if (order.kind === 'sell' && !partial) {
    return {
      clause: `it sells exactly ${sellT}${fee} and buys at least ${buyT}`,
      rows: [{ label: 'Sells exactly', value: sellR }, ...feeRows, { label: 'Buys at least', value: buyR }],
    }
  }
  if (order.kind === 'buy' && !partial) {
    return {
      clause: `it buys exactly ${buyT} and sells at most ${sellT}${fee}`,
      rows: [{ label: 'Buys exactly', value: buyR }, { label: 'Sells at most', value: sellR }, ...feeRows],
    }
  }
  if (order.kind === 'sell') {
    return {
      clause: `it sells at most ${sellT}${fee} and buys at least ${buyT} per ${sellT}`,
      rows: [{ label: 'Sells at most', value: sellR }, ...feeRows, { label: 'Minimum rate', value: `${buyR} per ${sellR}` }],
    }
  }
  return {
    clause: `it buys at most ${buyT} and sells at most ${sellT} per ${buyT}${fee}`,
    rows: [{ label: 'Buys at most', value: buyR }, { label: 'Maximum rate', value: `${sellR} per ${buyR}` }, ...feeRows],
  }
}

function tokenDetail(token: Address, nativeEth: boolean): string {
  return nativeEth && sameAddress(token, COW_NATIVE_ETH) ? `ETH (${COW_NATIVE_ETH})` : token
}

/** State a lookup result on its node. */
export function applyCowLookup(node: DecodedFunction, claim: CowOrderClaim, result: CowOrderLookup, network: string): void {
  const base = claim.baseRows

  if (result.status === 'unavailable') {
    node.detailRows = [...(node.detailRows ?? []), { label: 'CoW API response', value: result.reason }]
    if (claim.action === 'presign' && !claim.reverts) {
      // A pre-signature enables an order whose terms the signer has not seen.
      // CoW Explorer reads the same API, so it is not an independent check.
      warn(
        node,
        'medium',
        '⚠️ The order terms are not in this transaction, and the CoW API did not return a matching order. Sign only after ' +
          'the order terms show here and you have reviewed them.'
      )
      node.rows = [...base]
      return
    }
    // Removing a pre-signature or cancelling only reduces what an order can do.
    node.rows = [
      { label: 'Order details', value: 'The order terms are not in this transaction. The CoW API did not return them.' },
      ...base,
    ]
    return
  }

  if (result.status === 'mismatch') {
    warn(
      node,
      'high',
      '⚠️ The CoW API returned an order that does not match this orderUid. The order terms are not shown.'
    )
    node.rows = [...base]
    node.detailRows = [...(node.detailRows ?? []), { label: 'CoW API response', value: result.reason }]
    return
  }

  const order = result.order
  const terms = tradeTerms(order, network)
  const ownerReceives = order.receiver === ZERO_ADDRESS || sameAddress(order.receiver, claim.owner)
  const receiver = ownerReceives ? `${claim.owner} (the owner)` : order.receiver

  if (claim.action === 'presign' && claim.ownerIsSender) {
    node.title = `${claim.actor} pre-signs a CoW Protocol order: ${terms.clause}.`
  }
  node.rows = [
    ...terms.rows,
    { label: 'Receiver', value: receiver },
    ...(order.partiallyFillable
      ? [{ label: 'Partially fillable', value: 'yes. The amounts are limits.' }]
      : []),
    ...(usesEthAddressElsewhere(order)
      ? [
          {
            label: 'Settlement',
            value:
              'GPv2Settlement does not settle this order, because it accepts the ETH address only as the buy token with an erc20 buy token balance.',
          },
        ]
      : []),
    ...base,
  ]
  node.detailRows = [
    ...(node.detailRows ?? []),
    { label: 'Order details', value: 'From the CoW API. The fields hash to the order digest in the orderUid.' },
    { label: 'Order kind', value: order.kind },
    { label: 'Sell token', value: tokenDetail(order.sellToken, false) },
    { label: 'Buy token', value: tokenDetail(order.buyToken, isNativeEthBuy(order)) },
    ...(order.partiallyFillable ? [] : [{ label: 'Partially fillable', value: 'no' }]),
    ...(order.feeAmount === 0n ? [{ label: 'Fee', value: '0' }] : []),
    { label: 'App data', value: order.appData },
    { label: 'Sell token balance', value: order.sellTokenBalance },
    { label: 'Buy token balance', value: order.buyTokenBalance },
  ]
  // The verified addresses go through the address book check.
  node.parameters = [
    ...node.parameters,
    { name: 'order.sellToken (CoW API, verified)', type: 'address', value: order.sellToken },
    { name: 'order.buyToken (CoW API, verified)', type: 'address', value: order.buyToken },
    { name: 'order.receiver (CoW API, verified)', type: 'address', value: ownerReceives ? claim.owner : order.receiver },
  ]
}

/**
 * Look up and verify every CoW orderUid in a decoded tree, and state each
 * result on its node. A high result on a nested node raises the calls above
 * it to high.
 */
export async function resolveCowOrders(
  decoded: { main: DecodedFunction; nested?: DecodedFunction[] } | null | undefined,
  network: string,
  options: CowLookupOptions = {}
): Promise<void> {
  if (!decoded) return
  const roots = [decoded.main, ...(decoded.nested ?? [])]
  const claimed = flattenTree(roots).filter(node => node.cowOrder)
  if (claimed.length === 0) return
  await Promise.all(
    claimed.map(async node => {
      const result = await lookupCowOrder(node.cowOrder!, network, options)
      applyCowLookup(node, node.cowOrder!, result, network)
    })
  )
  // A nested high result raises its ancestors, as liftChildRisk does at decode time.
  const lift = (node: DecodedFunction): boolean => {
    let high = node.riskLevel === 'high'
    for (const child of node.children ?? []) if (lift(child)) high = true
    if (high) raiseRisk(node, 'high')
    return high
  }
  for (const node of decoded.nested ?? []) if (lift(node)) raiseRisk(decoded.main, 'high')
  lift(decoded.main)
}
