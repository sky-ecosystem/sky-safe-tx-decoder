/**
 * Tests for the CoW Protocol GPv2Settlement decoder and the CoW API order
 * check. Every CoW API answer is a stub. The synthetic orders are hashed
 * through the typed-data registry. The real vector is a filled mainnet order,
 * recomputed offline from its fields.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Address, Hex } from 'viem'
import { encodeFunctionData, getAddress } from 'viem'
import { createCallTreeDecoders, decodeBuiltIn } from './call-tree.js'
import { decoderRegistry } from './registry.js'
import { treeFindings } from './tree-common.js'
import {
  COW_NATIVE_ETH,
  GPV2_SETTLEMENT_ABI,
  GPV2_SETTLEMENT_ADDRESS,
  cowOrderDigest,
  parseCowApiOrder,
  parseOrderUid,
  resolveCowOrders,
  type CowApiOrder,
} from './cow-settlement.js'
import { getTypedDataFormat, COW_ORDER_FORMAT_ID } from './typed-data.js'
import {
  COW_OTHER_RECEIVER,
  COW_USDC,
  COW_USDS,
  buildCowOrder,
  cowFetchStub,
  packOrderUid,
} from '../test-helpers/cow-order.js'
import { SYNTHETIC_SAFE } from '../test-helpers/flash-loan-bundle.js'

for (const decoder of createCallTreeDecoders()) decoderRegistry.register(decoder)

/** A fixed clock before every validTo in this file. */
const NOW = new Date('2026-12-01T00:00:00Z')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
})

async function decodeAndResolve(
  data: Hex,
  orders: Record<string, unknown>,
  options: { network?: string; safe?: Address; fetch?: typeof fetch } = {}
) {
  const network = options.network ?? 'ethereum'
  const safe = options.safe ?? SYNTHETIC_SAFE
  const decoded = decodeBuiltIn(GPV2_SETTLEMENT_ADDRESS, data, network, { executor: safe, safe })!
  const calls: string[] = []
  await resolveCowOrders(decoded, network, { fetch: options.fetch ?? cowFetchStub(orders, calls) })
  return { decoded, node: decoded.main, calls }
}

const row = (node: { rows?: Array<{ label: string; value: string }> }, label: string) =>
  node.rows?.find(r => r.label === label)?.value

describe('CoW orderUid', () => {
  it('splits a 56-byte uid into digest, owner and validTo', () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    expect(parseOrderUid(built.uid)).toEqual({ digest: built.digest, owner: SYNTHETIC_SAFE, validTo: 1893456000 })
  })

  it('does not parse a uid of another length', () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    expect(parseOrderUid(built.uid.slice(0, -2) as Hex)).toBeNull()
    expect(parseOrderUid(`${built.uid}00` as Hex)).toBeNull()
  })
})

describe('GPv2 order digest', () => {
  it('uses the domain and type of the verified source', () => {
    const format = getTypedDataFormat(COW_ORDER_FORMAT_ID)!
    expect(format.domain({ chainId: 1, verifyingContract: GPV2_SETTLEMENT_ADDRESS })).toEqual({
      name: 'Gnosis Protocol',
      version: 'v2',
      chainId: 1,
      verifyingContract: GPV2_SETTLEMENT_ADDRESS,
    })
    const typeString = `Order(${format.types.Order!.map(f => `${f.type} ${f.name}`).join(',')})`
    expect(typeString).toBe(
      'Order(address sellToken,address buyToken,address receiver,uint256 sellAmount,uint256 buyAmount,uint32 validTo,' +
        'bytes32 appData,uint256 feeAmount,string kind,bool partiallyFillable,string sellTokenBalance,string buyTokenBalance)'
    )
  })

  it('recomputes the digest of a real filled mainnet order offline', () => {
    // GET https://api.cow.fi/mainnet/api/v1/orders/<uid>, fields as served.
    const uid: Hex =
      '0xac14bb67f98e379d2702b027bb57b514543d5bca8be6ad955e6829d3e495c1b9f0e22ba1368f90e54dfd68b1442aa5aecdf6ce6a6b230b88'
    const owner: Address = '0xF0E22BA1368F90E54dFD68b1442AA5aecdf6CE6A'
    const order: CowApiOrder = {
      owner,
      sellToken: '0xdC035D45d973E3EC169d2276DDab16f1e407384F',
      buyToken: COW_NATIVE_ETH,
      receiver: owner,
      sellAmount: 22164395783927640925698n,
      buyAmount: 14000000000000000000n,
      validTo: 1797458824,
      appData: '0xc888817a4505eb870b427ee209e1601a399c55e79d5ebe18c680b7bc9b3d02c2',
      feeAmount: 0n,
      kind: 'buy',
      partiallyFillable: false,
      sellTokenBalance: 'erc20',
      buyTokenBalance: 'erc20',
    }
    const parts = parseOrderUid(uid)!
    expect(parts.owner).toBe(owner)
    expect(parts.validTo).toBe(1797458824)
    expect(cowOrderDigest(order, 1)).toBe(parts.digest)
    expect(parts.digest).toBe('0xac14bb67f98e379d2702b027bb57b514543d5bca8be6ad955e6829d3e495c1b9')
    expect(packOrderUid(parts.digest, owner, 1797458824)).toBe(uid)
  })

  it('binds the digest to the chain', () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    expect(cowOrderDigest(built.order, 8453)).not.toBe(built.digest)
  })
})

describe('setPreSignature with a verified order', () => {
  it('states a sell order: sells exactly, buys at least', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    const { node, calls } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(calls).toEqual([`https://api.cow.fi/mainnet/api/v1/orders/${built.uid}`])
    expect(node.title).toBe('The Safe pre-signs a CoW Protocol order: it sells exactly 250,000 USDC and buys at least 249,500 USDS.')
    expect(node.rows).toEqual([
      { label: 'Sells exactly', value: '250,000 USDC' },
      { label: 'Buys at least', value: '249,500 USDS' },
      { label: 'Receiver', value: `${SYNTHETIC_SAFE} (the owner)` },
      { label: 'Valid until', value: '1 Jan 2030, 00:00 UTC' },
      { label: 'Owner', value: SYNTHETIC_SAFE },
      { label: 'CoW Explorer', value: `https://explorer.cow.fi/orders/${built.uid}` },
    ])
    // The digest is in the details, first, and not in the default view.
    expect(node.hashes).toBeUndefined()
    expect(node.detailRows![0]).toEqual({ label: 'Order digest', value: built.digest })
    expect(node.warnings ?? []).toEqual([])
    expect(treeFindings({ main: node }).high).toHaveLength(0)
    expect(node.detailRows!.find(r => r.label === 'App data')!.value).toBe(built.order.appData)
  })

  it('states a buy order of native ETH: buys exactly, sells at most', async () => {
    const built = buildCowOrder({
      owner: SYNTHETIC_SAFE,
      kind: 'buy',
      sellToken: COW_USDS,
      buyToken: COW_NATIVE_ETH,
      sellAmount: 40_000n * 10n ** 18n,
      buyAmount: 10n * 10n ** 18n,
    })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(node.title).toBe('The Safe pre-signs a CoW Protocol order: it buys exactly 10 ETH and sells at most 40,000 USDS.')
    expect(row(node, 'Buys exactly')).toBe('10 ETH')
    expect(row(node, 'Sells at most')).toBe('40,000 USDS')
  })

  it('states a partially fillable sell order as limits and a rate', async () => {
    const built = buildCowOrder({
      owner: SYNTHETIC_SAFE,
      partiallyFillable: true,
      sellToken: COW_USDS,
      buyToken: COW_USDC,
      sellAmount: 1_000_000n * 10n ** 18n,
      buyAmount: 999_000n * 10n ** 6n,
      receiver: COW_OTHER_RECEIVER,
    })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(node.title).toBe(
      'The Safe pre-signs a CoW Protocol order: it sells at most 1,000,000 USDS and buys at least 999,000 USDC per 1,000,000 USDS.'
    )
    expect(node.rows!.slice(0, 4)).toEqual([
      { label: 'Sells at most', value: '1,000,000 USDS' },
      { label: 'Minimum rate', value: '999,000 USDC per 1,000,000 USDS' },
      { label: 'Receiver', value: COW_OTHER_RECEIVER },
      { label: 'Partially fillable', value: 'yes. The amounts are limits.' },
    ])
    expect(node.warnings ?? []).toEqual([])
  })

  it('states a partially fillable buy order as limits and a rate', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE, kind: 'buy', partiallyFillable: true })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(node.title).toBe(
      'The Safe pre-signs a CoW Protocol order: it buys at most 249,500 USDS and sells at most 250,000 USDC per 249,500 USDS.'
    )
    expect(row(node, 'Maximum rate')).toBe('250,000 USDC per 249,500 USDS')
  })

  it('states a non-zero fee in the title and a row', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE, feeAmount: 25n * 10n ** 6n })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(node.title).toBe(
      'The Safe pre-signs a CoW Protocol order: it sells exactly 250,000 USDC plus a fee of 25 USDC and buys at least 249,500 USDS.'
    )
    expect(row(node, 'Fee')).toBe('25 USDC, in addition to the sell amount')
  })

  it('shows a token outside the token list with its full address in the row', async () => {
    const token = getAddress('0x1234567890123456789012345678901234567890')
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE, buyToken: token, buyAmount: 5n })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(node.title).toBe(
      'The Safe pre-signs a CoW Protocol order: it sells exactly 250,000 USDC and buys at least 5 raw units of a token outside the token list.'
    )
    expect(row(node, 'Buys at least')).toBe(`5 raw units of token ${token}`)
  })

  it('reads the Base API and the Base domain on Base', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE, buyToken: COW_NATIVE_ETH, buyAmount: 2n * 10n ** 18n }, 8453)
    const { node, calls } = await decodeAndResolve(built.presign(), { [built.uid]: built.api }, { network: 'base' })
    expect(calls[0]).toBe(`https://api.cow.fi/base/api/v1/orders/${built.uid}`)
    expect(row(node, 'CoW Explorer')).toBe(`https://explorer.cow.fi/base/orders/${built.uid}`)
    expect(node.warnings ?? []).toEqual([])
    expect(row(node, 'Buys at least')).toBe('2 ETH')
  })
})

describe('the ETH address', () => {
  const settlementNote =
    'GPv2Settlement does not settle this order, because it accepts the ETH address only as the buy token with an erc20 buy token balance.'

  it('reads as ETH for the buy token with an erc20 balance, with no settlement row', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE, buyToken: COW_NATIVE_ETH, buyAmount: 2n * 10n ** 18n })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(row(node, 'Buys at least')).toBe('2 ETH')
    expect(row(node, 'Settlement')).toBeUndefined()
  })

  it('shows the full address for a buy token with an internal balance, and states that the order does not settle', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE, buyToken: COW_NATIVE_ETH, buyAmount: 2n, buyTokenBalance: 'internal' })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(row(node, 'Buys at least')).toBe(`2 raw units of token ${COW_NATIVE_ETH}`)
    expect(row(node, 'Settlement')).toBe(settlementNote)
    expect(node.warnings ?? []).toEqual([])
  })

  it('shows the full address for the sell token, and states that the order does not settle', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE, sellToken: COW_NATIVE_ETH, sellAmount: 3n })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(node.title).toBe(
      'The Safe pre-signs a CoW Protocol order: it sells exactly 3 raw units of a token outside the token list and buys at least 249,500 USDS.'
    )
    expect(row(node, 'Sells exactly')).toBe(`3 raw units of token ${COW_NATIVE_ETH}`)
    expect(row(node, 'Settlement')).toBe(settlementNote)
    expect(node.detailRows!.find(r => r.label === 'Sell token')!.value).toBe(COW_NATIVE_ETH)
  })
})

describe('setPreSignature(false) and invalidateOrder', () => {
  it('states the removal of a pre-signature', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    const { node } = await decodeAndResolve(built.presign(false), { [built.uid]: built.api })
    expect(node.title).toBe('The Safe removes its pre-signature from a CoW Protocol order.')
    expect(row(node, 'Sells exactly')).toBe('250,000 USDC')
  })

  it('states a cancellation', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    const { node } = await decodeAndResolve(built.invalidate(), { [built.uid]: built.api })
    expect(node.title).toBe('The Safe cancels a CoW Protocol order: GPv2Settlement marks the order as filled and does not settle it.')
    expect(node.signature).toBe('invalidateOrder(bytes)')
  })
})

describe('when the order cannot be verified', () => {
  it('warns at medium on a pre-signature whose fetch fails, so the all-clear does not print', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    const failing = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    const { decoded, node } = await decodeAndResolve(built.presign(), {}, { fetch: failing })
    expect(node.title).toBe('The Safe pre-signs a CoW Protocol order.')
    expect(node.rows).toEqual([
      { label: 'Valid until', value: '1 Jan 2030, 00:00 UTC' },
      { label: 'Owner', value: SYNTHETIC_SAFE },
      { label: 'CoW Explorer', value: `https://explorer.cow.fi/orders/${built.uid}` },
    ])
    expect(node.warnings).toEqual(['⚠️ The order terms are not in this transaction, and the CoW API did not return a matching order. Sign only after the order terms show here and you have reviewed them.'])
    expect(node.riskLevel).toBe('medium')
    // The CLI verdict and the UI summary count this finding.
    const findings = treeFindings(decoded)
    expect(findings.medium).toHaveLength(1)
    expect(findings.high).toHaveLength(0)
    expect(node.detailRows!.find(r => r.label === 'CoW API response')!.value).toBe('the request failed: fetch failed')
  })

  it('warns at medium on a pre-signature whose order the API does not find', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    const { decoded, node } = await decodeAndResolve(built.presign(), {})
    expect(node.warnings).toEqual(['⚠️ The order terms are not in this transaction, and the CoW API did not return a matching order. Sign only after the order terms show here and you have reviewed them.'])
    expect(treeFindings(decoded).medium).toHaveLength(1)
    expect(node.detailRows!.find(r => r.label === 'CoW API response')!.value).toBe('the CoW API answered 404: the order is not found')
    expect(row(node, 'Sells exactly')).toBeUndefined()
  })

  it('warns at medium on a pre-signature whose API answer is not an order, or a 5xx', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: { ...built.api, kind: 'Sell' } })
    expect(node.riskLevel).toBe('medium')
    expect(node.detailRows!.find(r => r.label === 'CoW API response')!.value).toBe('the response is not a valid order: field kind')
    const failing = (async () => new Response('busy', { status: 503 })) as unknown as typeof fetch
    const second = await decodeAndResolve(built.presign(), {}, { fetch: failing })
    expect(second.node.riskLevel).toBe('medium')
    expect(second.node.detailRows!.find(r => r.label === 'CoW API response')!.value).toBe('the CoW API answered HTTP 503')
  })

  it('keeps a removal or a cancellation neutral when the API does not return the order', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    for (const data of [built.presign(false), built.invalidate()]) {
      const { decoded, node } = await decodeAndResolve(data, {})
      expect(node.warnings ?? []).toEqual([])
      expect(treeFindings(decoded).medium).toHaveLength(0)
      expect(row(node, 'Order details')).toBe('The order terms are not in this transaction. The CoW API did not return them.')
    }
  })

  it('raises a high warning when the API order does not match the uid digest', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    const tampered = { ...built.api, buyAmount: '1' }
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: tampered })
    expect(node.title).toBe('The Safe pre-signs a CoW Protocol order.')
    expect(node.warnings).toEqual([
      '⚠️ The CoW API returned an order that does not match this orderUid. The order terms are not shown.',
    ])
    expect(node.riskLevel).toBe('high')
    expect(treeFindings({ main: node }).high).toHaveLength(1)
    // No field from the API order is shown.
    expect(row(node, 'Buys at least')).toBeUndefined()
    expect(row(node, 'Receiver')).toBeUndefined()
    expect(row(node, 'CoW Explorer')).toBe(`https://explorer.cow.fi/orders/${built.uid}`)
  })

  it('raises a high warning when the API owner or validTo differs from the uid', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: { ...built.api, validTo: 1893456001 } })
    expect(node.riskLevel).toBe('high')
    expect(node.detailRows!.find(r => r.label === 'CoW API response')!.value).toContain('validTo 1893456001')
  })

  it('treats an order signed for another chain as a mismatch', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE }, 11155111)
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(node.riskLevel).toBe('high')
  })
})

describe('orderUid checks from calldata', () => {
  it('does not decode an orderUid of the wrong length', async () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    const short = built.uid.slice(0, -2) as Hex
    const data = encodeFunctionData({ abi: GPV2_SETTLEMENT_ABI, functionName: 'setPreSignature', args: [short, true] })
    const calls: string[] = []
    const decoded = decodeBuiltIn(GPV2_SETTLEMENT_ADDRESS, data, 'ethereum', { executor: SYNTHETIC_SAFE, safe: SYNTHETIC_SAFE })!
    await resolveCowOrders(decoded, 'ethereum', { fetch: cowFetchStub({}, calls) })
    expect(decoded.main.name).toBe('not decoded')
    expect(decoded.main.riskLevel).toBe('high')
    expect(decoded.main.warnings![0]).toContain('The orderUid is 55 bytes. A CoW Protocol orderUid is 56 bytes. GPv2Settlement rejects the call.')
    expect(calls).toEqual([])
  })

  it('states in the title that the call reverts when the owner is not the Safe, without a rating', async () => {
    const other = getAddress('0x0000000000000000000000000000000000000abc')
    const built = buildCowOrder({ owner: other })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(node.title).toBe('The Safe calls setPreSignature for a CoW Protocol order owned by another address. The call reverts.')
    expect(row(node, 'Owner')).toBe(other)
    expect(row(node, 'Revert reason')).toBe('GPv2Settlement accepts setPreSignature only from the order owner.')
    expect(node.warnings ?? []).toEqual([])
    expect(node.riskLevel).toBe('low')
  })

  it('states a reverting invalidateOrder in the title', async () => {
    const other = getAddress('0x0000000000000000000000000000000000000abc')
    const built = buildCowOrder({ owner: other })
    const { node } = await decodeAndResolve(built.invalidate(), {})
    expect(node.title).toBe('The Safe calls invalidateOrder for a CoW Protocol order owned by another address. The call reverts.')
    expect(row(node, 'Revert reason')).toBe('GPv2Settlement accepts invalidateOrder only from the order owner.')
    expect(node.warnings ?? []).toEqual([])
  })

  it('does not warn on a reverting pre-signature whose order the API does not return', async () => {
    const other = getAddress('0x0000000000000000000000000000000000000abc')
    const built = buildCowOrder({ owner: other })
    const { node } = await decodeAndResolve(built.presign(), {})
    expect(node.warnings ?? []).toEqual([])
    expect(node.riskLevel).toBe('low')
  })

  it('states an expiry that has passed as a fact', async () => {
    vi.setSystemTime(new Date('2031-01-01T00:00:00Z'))
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    const { node } = await decodeAndResolve(built.presign(), { [built.uid]: built.api })
    expect(row(node, 'Valid until')).toBe(
      '1 Jan 2030, 00:00 UTC. The date has passed. GPv2Settlement does not settle the order after this date.'
    )
    expect(node.warnings ?? []).toEqual([])
  })

  it('leaves other GPv2Settlement selectors to the Safe API decoding at the top level', () => {
    const data = '0x13d79a0b00' as Hex // settle selector, not decoded here
    expect(decodeBuiltIn(GPV2_SETTLEMENT_ADDRESS, data, 'ethereum', { executor: SYNTHETIC_SAFE, safe: SYNTHETIC_SAFE })).toBeUndefined()
  })

  it('does not claim GPv2Settlement on a network without a CoW API entry', () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    expect(decodeBuiltIn(GPV2_SETTLEMENT_ADDRESS, built.presign(), 'arbitrum', { executor: SYNTHETIC_SAFE })).toBeUndefined()
  })
})

describe('parseCowApiOrder', () => {
  it('reads a null receiver as the zero address', () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    const parsed = parseCowApiOrder({ ...built.api, receiver: null })
    expect('order' in parsed && parsed.order.receiver).toBe('0x0000000000000000000000000000000000000000')
  })

  it('rejects an amount that is not a decimal integer', () => {
    const built = buildCowOrder({ owner: SYNTHETIC_SAFE })
    expect(parseCowApiOrder({ ...built.api, sellAmount: '1e18' })).toEqual({ error: 'field sellAmount' })
  })
})
