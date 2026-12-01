/**
 * Tests for findEmbeddedSafeTransactions, and for the generic warnings on
 * calls that involve Bundler3 and GeneralAdapter1. Every bundle is synthetic.
 */

import { describe, expect, it } from 'vitest'
import type { Address, Hex } from 'viem'
import { concat, encodeFunctionData, encodePacked, getAddress, parseAbi, pad } from 'viem'
import { buildBundle, SYNTHETIC_SAFE, USDC } from '../test-helpers/flash-loan-bundle.js'
import { findEmbeddedSafeTransactions } from './embedded-transactions.js'
import { BUNDLER3_ABI, BUNDLER3_ADDRESS, GENERAL_ADAPTER1_ABI, GENERAL_ADAPTER1_ADDRESS } from '../decoders/morpho-bundler3.js'
import { createCallTreeDecoders, decodeBuiltIn } from '../decoders/call-tree.js'
import { decoderRegistry } from '../decoders/registry.js'
import { treeFindings } from '../decoders/tree-common.js'
import { decodeMultiSend } from './multisend-decoder.js'

for (const decoder of createCallTreeDecoders()) decoderRegistry.register(decoder)

const ZERO32 = pad('0x00')
const ERC20 = parseAbi(['function approve(address spender, uint256 amount)', 'function transfer(address to, uint256 amount)'])
const decode = (to: Address, data: Hex) => decodeBuiltIn(to, data, 'ethereum', { executor: SYNTHETIC_SAFE, safe: SYNTHETIC_SAFE })

function multiSend(entries: Array<{ to: Address; data: Hex }>): Hex {
  const packed = concat(entries.map(e => encodePacked(['uint8', 'address', 'uint256', 'uint256', 'bytes'], [0, e.to, 0n, BigInt((e.data.length - 2) / 2), e.data])))
  return encodeFunctionData({ abi: parseAbi(['function multiSend(bytes transactions) payable']), functionName: 'multiSend', args: [packed] })
}

describe('findEmbeddedSafeTransactions', () => {
  it('computes the embedded safeTxHash at the outer nonce + 1', async () => {
    const bundle = await buildBundle()
    const tree = decode(BUNDLER3_ADDRESS, bundle.outer.data)
    const found = findEmbeddedSafeTransactions({
      trees: [{ decoded: tree }],
      chainId: 1,
      safeAddress: bundle.safe,
      version: '1.3.0',
      nonce: bundle.outer.nonce,
    })
    expect(found).toHaveLength(1)
    // The finder writes the nonce into the card's title.
    expect(tree!.nested![0]!.children![1]!.title).toBe(
      'The Safe executes an embedded Safe transaction at nonce 41, with 1 call and its signatures.'
    )
    expect(found[0]!.location).toBe('Flash loan step 2')
    expect(found[0]!.nonce).toBe('41')
    expect(found[0]!.hashes!.safeTxHash).toBe(bundle.embeddedSafeTxHash)
  })

  it('finds the embedded transaction in a MultiSend entry, with its batch position', async () => {
    const bundle = await buildBundle()
    const data = multiSend([{ to: BUNDLER3_ADDRESS, data: bundle.outer.data }])
    const entries = decodeMultiSend(data)!
    const found = findEmbeddedSafeTransactions({
      trees: entries.map((e, i) => ({ decoded: decode(e.to as Address, e.data), batch: i + 1 })),
      chainId: 1,
      safeAddress: bundle.safe,
      version: '1.3.0',
      nonce: bundle.outer.nonce,
    })
    expect(found[0]!.location).toBe('Call 1, flash loan step 2')
    expect(found[0]!.hashes!.safeTxHash).toBe(bundle.embeddedSafeTxHash)
  })

  it('does not count an execTransaction on another account', async () => {
    const bundle = await buildBundle({ execTarget: getAddress('0x0ddba11000000000000000000000000000000000') })
    const decoded = decode(BUNDLER3_ADDRESS, bundle.outer.data)
    expect(findEmbeddedSafeTransactions({ trees: [{ decoded }], chainId: 1, safeAddress: bundle.safe, version: '1.3.0', nonce: 40 })).toEqual([])
    const node = decoded!.nested![0]!.children![1]!
    expect(node.title).toBe('Morpho Bundler3 calls execTransaction on the address in the Target row. The address is not the Safe.')
    expect(node.rows!.find(r => r.label === 'Target')!.value).toBe(getAddress('0x0ddba11000000000000000000000000000000000'))
  })
})

describe('ERC-20 and adapter calls involving Bundler3 and GeneralAdapter1', () => {
  it('describes an approval to Bundler3 like any other approval', () => {
    const decoded = decode(USDC, encodeFunctionData({ abi: ERC20, functionName: 'approve', args: [BUNDLER3_ADDRESS, 5n] }))!
    expect(decoded.main.title).toBe('The Safe approves Morpho Bundler3 to spend at most 0.000005 USDC.')
    expect(decoded.main.rows![0]).toEqual({ label: 'Spender', value: BUNDLER3_ADDRESS })
    expect(decoded.main.warnings ?? []).toEqual([])
    expect(treeFindings(decoded).high).toEqual([])
  })

  it('describes a transfer to GeneralAdapter1 or Bundler3 like any other transfer', () => {
    for (const [to, name] of [
      [GENERAL_ADAPTER1_ADDRESS, 'GeneralAdapter1'],
      [BUNDLER3_ADDRESS, 'Morpho Bundler3'],
    ] as const) {
      const decoded = decode(USDC, encodeFunctionData({ abi: ERC20, functionName: 'transfer', args: [to, 5n] }))!
      expect(decoded.main.title).toBe(`The Safe transfers 0.000005 USDC to ${name}.`)
      expect(decoded.main.rows!.slice(0, 2)).toEqual([
        { label: 'From', value: SYNTHETIC_SAFE },
        { label: 'To', value: to },
      ])
      expect(treeFindings(decoded).high).toEqual([])
    }
  })

  it('says a pull into GeneralAdapter1 repays a flash loan only inside its callback', async () => {
    const data = encodeFunctionData({
      abi: BUNDLER3_ABI,
      functionName: 'multicall',
      args: [[{ to: GENERAL_ADAPTER1_ADDRESS, data: encodeFunctionData({ abi: GENERAL_ADAPTER1_ABI, functionName: 'erc20TransferFrom', args: [USDC, GENERAL_ADAPTER1_ADDRESS, 5n] }), value: 0n, skipRevert: false, callbackHash: ZERO32 }]],
    })
    const outside = decode(BUNDLER3_ADDRESS, data)!.nested![0]!
    expect(outside.title).toBe('GeneralAdapter1 transfers 0.000005 USDC from the Safe to GeneralAdapter1.')
    const bundle = await buildBundle()
    const inside = decode(BUNDLER3_ADDRESS, bundle.outer.data)!.nested![0]!.children![2]!
    expect(inside.title).toMatch(/ The transfer funds the flash loan repayment\.$/)
  })

  it('states skipRevert as a fact on the call', async () => {
    const bundle = await buildBundle({ skipRevertOuter: true })
    const node = decode(BUNDLER3_ADDRESS, bundle.outer.data)!.nested![0]!
    expect(node.rows!.find(r => r.label === 'If the step reverts')!.value).toBe('Morpho Bundler3 executes the next step.')
  })
})
