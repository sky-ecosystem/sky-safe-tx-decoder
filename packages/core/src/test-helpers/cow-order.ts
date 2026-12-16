/**
 * Synthetic CoW Protocol orders for the decoder tests and the example
 * fixtures.
 *
 * `buildCowOrder` hashes an order through the typed-data registry, packs the
 * orderUid as `GPv2Order.packOrderUidParams` does, and returns the order in
 * the CoW API response shape with the calldata of a GPv2Settlement call.
 *
 * Every owner, receiver and amount is synthetic. Not compiled into the
 * package. See tsconfig.json.
 */

import type { Address, Hex } from 'viem'
import { concat, encodeFunctionData, getAddress, keccak256, stringToHex, toHex } from 'viem'
import { GPV2_SETTLEMENT_ABI, GPV2_SETTLEMENT_ADDRESS, cowOrderDigest, type CowApiOrder } from '../decoders/cow-settlement.js'

export const COW_USDC: Address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
export const COW_USDS: Address = '0xdC035D45d973E3EC169d2276DDab16f1e407384F'
/** 1 Jan 2030, 00:00 UTC. */
export const COW_VALID_TO = 1893456000
/** Synthetic app data: keccak256 of a fixed string. */
export const COW_APP_DATA: Hex = keccak256(stringToHex('synthetic CoW app data'))
/** A synthetic receiver other than the owner. */
export const COW_OTHER_RECEIVER: Address = getAddress('0x7ec1000000000000000000000000000000000002')

export interface BuiltCowOrder {
  order: CowApiOrder
  uid: Hex
  digest: Hex
  /** The order in the CoW API response shape: lowercase addresses, decimal strings. */
  api: Record<string, unknown>
  /** `setPreSignature(uid, signed)` calldata. */
  presign: (signed?: boolean) => Hex
  /** `invalidateOrder(uid)` calldata. */
  invalidate: () => Hex
}

/** Pack an orderUid: digest, owner, validTo. */
export function packOrderUid(digest: Hex, owner: Address, validTo: number): Hex {
  return concat([digest, owner.toLowerCase() as Hex, toHex(validTo, { size: 4 })])
}

/** The order in the CoW API response shape. */
export function toCowApiResponse(order: CowApiOrder, uid: Hex): Record<string, unknown> {
  const zero = order.receiver === '0x0000000000000000000000000000000000000000'
  return {
    uid,
    owner: order.owner.toLowerCase(),
    sellToken: order.sellToken.toLowerCase(),
    buyToken: order.buyToken.toLowerCase(),
    receiver: zero ? null : order.receiver.toLowerCase(),
    sellAmount: order.sellAmount.toString(),
    buyAmount: order.buyAmount.toString(),
    validTo: order.validTo,
    appData: order.appData,
    feeAmount: order.feeAmount.toString(),
    kind: order.kind,
    partiallyFillable: order.partiallyFillable,
    sellTokenBalance: order.sellTokenBalance,
    buyTokenBalance: order.buyTokenBalance,
    signingScheme: 'presign',
    signature: '0x',
    status: 'presignaturePending',
  }
}

/** A synthetic order, hashed through the typed-data registry. */
export function buildCowOrder(
  fields: Partial<CowApiOrder> & { owner: Address },
  chainId = 1,
  settlement: Address = GPV2_SETTLEMENT_ADDRESS
): BuiltCowOrder {
  const order: CowApiOrder = {
    sellToken: COW_USDC,
    buyToken: COW_USDS,
    receiver: '0x0000000000000000000000000000000000000000',
    sellAmount: 250_000n * 10n ** 6n,
    buyAmount: 249_500n * 10n ** 18n,
    validTo: COW_VALID_TO,
    appData: COW_APP_DATA,
    feeAmount: 0n,
    kind: 'sell',
    partiallyFillable: false,
    sellTokenBalance: 'erc20',
    buyTokenBalance: 'erc20',
    ...fields,
  }
  // cowOrderDigest hashes through the typed-data registry.
  const digest = cowOrderDigest(order, chainId, settlement)
  const uid = packOrderUid(digest, order.owner, order.validTo)
  return {
    order,
    uid,
    digest,
    api: toCowApiResponse(order, uid),
    presign: (signed = true) => encodeFunctionData({ abi: GPV2_SETTLEMENT_ABI, functionName: 'setPreSignature', args: [uid, signed] }),
    invalidate: () => encodeFunctionData({ abi: GPV2_SETTLEMENT_ABI, functionName: 'invalidateOrder', args: [uid] }),
  }
}

/** A fetch stub that answers the CoW API order route from a map of uid to response. A missing uid is a 404. */
export function cowFetchStub(orders: Record<string, unknown>, calls: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push(url)
    const uid = url.split('/orders/')[1]?.toLowerCase() ?? ''
    const body = Object.entries(orders).find(([key]) => key.toLowerCase() === uid)?.[1]
    if (body === undefined) return new Response(JSON.stringify({ errorType: 'NotFound' }), { status: 404 })
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}
