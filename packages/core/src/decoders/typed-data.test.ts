/**
 * Tests for the typed-data signature recovery, with the 1inch
 * AggregationRouterV6 order format. Every order and key is synthetic.
 */

import { describe, expect, it } from 'vitest'
import { hashTypedData } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { buildOneInchFill, MAKER, OTHER_KEY, SYNTHETIC_SAFE } from '../test-helpers/flash-loan-bundle.js'
import { decodeBuiltIn, createCallTreeDecoders } from './call-tree.js'
import { decoderRegistry } from './registry.js'
import { flattenTree } from './tree-common.js'
import { getTypedDataFormat, ONEINCH_ORDER_V6_FORMAT_ID, resolveTypedSignatures } from './typed-data.js'
import { ONEINCH_ROUTER_V6_ADDRESS, oneInchOrderHash, orderAddress } from './oneinch-router.js'

for (const decoder of createCallTreeDecoders()) decoderRegistry.register(decoder)

async function fillNode(options: Parameters<typeof buildOneInchFill>[0] = {}) {
  const fill = await buildOneInchFill(options)
  const decoded = decodeBuiltIn(ONEINCH_ROUTER_V6_ADDRESS, fill.data, 'ethereum', { executor: SYNTHETIC_SAFE, safe: SYNTHETIC_SAFE })!
  await resolveTypedSignatures(decoded, 'ethereum')
  return { order: fill.order, node: flattenTree([decoded.main])[0]! }
}

describe('typed-data signatures', () => {
  it('computes the same 1inch order hash with viem as the router hashing', async () => {
    const { order: o } = await fillNode()
    const format = getTypedDataFormat(ONEINCH_ORDER_V6_FORMAT_ID)!
    const viemHash = hashTypedData({
      domain: format.domain({ chainId: 1, verifyingContract: ONEINCH_ROUTER_V6_ADDRESS }),
      types: format.types as never,
      primaryType: 'Order',
      message: {
        salt: o.salt,
        maker: orderAddress(o.maker),
        receiver: orderAddress(o.receiver),
        makerAsset: orderAddress(o.makerAsset),
        takerAsset: orderAddress(o.takerAsset),
        makingAmount: o.makingAmount,
        takingAmount: o.takingAmount,
        makerTraits: o.makerTraits,
      } as never,
    })
    expect(viemHash).toBe(oneInchOrderHash(o, 1))
  })

  it('recovers the maker of a fillOrder', async () => {
    const { node } = await fillNode()
    // One signer row, first, with the full address.
    expect(node.rows![0]).toEqual({ label: 'Signed by', value: MAKER })
    expect(node.rows!.find(r => r.label === 'Signature')).toBeUndefined()
    // The order hash is computed for the recovery and is not shown.
    expect((node.hashes ?? []).map(h => h.label)).not.toContain('1inch order hash')
    // The recovered maker is an address parameter, so the address book check sees it.
    expect(node.parameters.find(p => p.name === 'maker (recovered from the signature)')!.value).toBe(MAKER)
  })

  it('states a signature from another account, without a warning', async () => {
    const { node } = await fillNode({ signerKey: OTHER_KEY })
    const other = privateKeyToAccount(OTHER_KEY).address
    expect(node.rows![0]).toEqual({ label: 'Signed by', value: other })
    expect(node.rows!.find(r => r.label === 'Maker in the order')!.value).toBe(MAKER)
    const item = node.rows!.find(r => r.label === 'Signature')!
    expect(item.value).toBe('The signer is not the maker of the 1inch limit order. The 1inch router rejects a first fill of this order.')
    expect(node.riskLevel).not.toBe('high')
  })

  it('states a smart-contract wallet maker and what to do', async () => {
    const { node } = await fillNode({ contractOrder: true })
    expect(node.rows![0]).toEqual({ label: 'Signed by', value: MAKER })
    const item = node.rows!.find(r => r.label === 'Signature')!
    expect(item.value).toBe(
      'A smart-contract wallet signs the 1inch limit order. The tool does not verify the signature of a ' +
        'smart-contract wallet. Confirm the maker address with the counterparty before signing.'
    )
  })
})
