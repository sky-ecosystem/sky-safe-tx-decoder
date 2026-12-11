/**
 * Tests for the call-tree decoders: Bundler3, GeneralAdapter1, an embedded
 * Safe execTransaction, the 1inch fills, the UsdsPsmWrapper and ERC-20 calls.
 *
 * Every call is synthetic. See src/test-helpers/flash-loan-bundle.ts.
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Address, Hex } from 'viem'
import { encodeFunctionData, parseAbi } from 'viem'
import {
  buildBundle,
  buildOneInchFill,
  buildPsmCall,
  makerTraitsFor,
  multiSendData,
  transferData,
  FUTURE_EXPIRY,
  MAKER,
  SYNTHETIC_SAFE,
  DAI,
  RECIPIENT,
  USDC,
} from '../test-helpers/flash-loan-bundle.js'
import { createCallTreeDecoders, createOneInchRouterDecoder, createUsdsPsmWrapperDecoder, decodeBuiltIn, decodeCallTree } from './call-tree.js'
import { decoderRegistry } from './registry.js'
import { decodeMultiSend } from '../security/multisend-decoder.js'
import { flattenTree, treeFindings } from './tree-common.js'
import { isCallFullyDecoded } from '../utils/forwarded-calls.js'
import { GENERAL_ADAPTER1_ABI, GENERAL_ADAPTER1_ADDRESS, BUNDLER3_ABI, BUNDLER3_ADDRESS } from './morpho-bundler3.js'
import { USDS_PSM_WRAPPER_ABI, USDS_PSM_WRAPPER_ADDRESS } from './usds-psm-wrapper.js'
import { ONEINCH_ROUTER_V6_ADDRESS } from './oneinch-router.js'
import { SAFE_EXEC_TRANSACTION_ABI, parseMultiSendStrict } from './safe-exec.js'
import type { DecodedFunction } from './types.js'
import { LockstakeEngineDecoder, resolveHopeInBatch } from './lockstake-engine.js'

for (const decoder of createCallTreeDecoders()) decoderRegistry.register(decoder)

const decode = (to: Address, data: Hex) => decodeBuiltIn(to, data, 'ethereum', { executor: SYNTHETIC_SAFE, safe: SYNTHETIC_SAFE })!

async function decodeBundle(options: Parameters<typeof buildBundle>[0] = {}) {
  const bundle = await buildBundle(options)
  const decoded = decode(BUNDLER3_ADDRESS, bundle.outer.data)
  const nodes = flattenTree(decoded.nested)
  const byPath = (path: string): DecodedFunction => {
    const node = nodes.find(n => n.path === path)
    if (!node) throw new Error(`no node at ${path}`)
    return node
  }
  return { bundle, decoded, nodes, byPath }
}

async function decodeFill(options: Parameters<typeof buildOneInchFill>[0] = {}) {
  const fill = await buildOneInchFill(options)
  return decode(fill.to, fill.data).main
}

afterEach(() => {
  vi.useRealTimers()
})

describe('a flash-loan bundle', () => {
  it('decodes every level, with numeric positions and plain locations', async () => {
    const { decoded, nodes, byPath, bundle } = await decodeBundle()
    expect(decoded.main.name).toBe('multicall')
    expect(nodes.map(n => n.path)).toEqual(['1', '1.1', '1.2', '1.2.1', '1.3'])
    expect(byPath('1').name).toBe('morphoFlashLoan')
    expect(byPath('1.1').name).toBe('erc20Transfer')
    expect(byPath('1.2').name).toBe('execTransaction')
    expect(byPath('1.2.1').name).toBe('transfer')
    expect(byPath('1.3').name).toBe('erc20TransferFrom')
    // Each card has a short label. The nesting shows by indentation.
    expect(byPath('1').location).toBe('Step 1')
    expect(byPath('1.2').location).toBe('Flash loan step 2')
    expect(byPath('1.2.1').location).toBe('Embedded Safe transaction, call 1')
    expect(nodes.some(n => n.riskLevel === 'high')).toBe(false)
    expect(isCallFullyDecoded({ data: bundle.outer.data, custom: decoded, decoded: false })).toBe(true)
    // The callbackHash of a flash loan is checked, and is not shown.
    expect(byPath('1').callFields?.map(f => f.name)).toEqual(['value', 'skipRevert'])
    expect(byPath('1').hashes ?? []).toEqual([])
  })

  it('explains each call in plain words from its arguments', async () => {
    const { byPath, bundle } = await decodeBundle()
    const { decoded } = await decodeBundle()
    expect(decoded.main.title).toBe('The Safe calls Morpho Bundler3 with 1 step.')
    expect(byPath('1').title).toBe(
      'GeneralAdapter1 borrows 100,000 USDC from Morpho as a flash loan. The 3 steps below execute before the flash loan is repaid.'
    )
    expect(byPath('1.1').title).toBe('GeneralAdapter1 transfers 100,000 USDC to the Safe.')
    expect(byPath('1.2').title).toBe('The Safe executes an embedded Safe transaction, with 1 call and its signatures.')
    expect(byPath('1.3').title).toBe(
      'GeneralAdapter1 transfers 100,000 USDC from the Safe to GeneralAdapter1. The transfer funds the flash loan repayment.'
    )
    expect(byPath('1.3').rows).toEqual([
      { label: 'Token', value: USDC },
      { label: 'From', value: bundle.safe },
    ])
    expect(byPath('1.2.1').title).toBe('The Safe transfers 1 DAI to the address in the To row.')
    expect(byPath('1.2.1').rows).toEqual([
      { label: 'From', value: bundle.safe },
      { label: 'To', value: RECIPIENT },
    ])
    // A title does not carry a hex address.
    for (const node of flattenTree([decoded.main, ...(decoded.nested ?? [])])) {
      expect(node.title).not.toMatch(/0x[0-9a-fA-F]{40}/)
    }
  })

  it('decodes a batch in the embedded transaction, with a location for each call', async () => {
    const { byPath } = await decodeBundle({
      embeddedCalls: [
        { to: DAI, data: transferData(RECIPIENT, 1n) },
        { to: USDC, data: transferData(RECIPIENT, 2n) },
      ],
    })
    expect(byPath('1.2.2').location).toBe('Embedded Safe transaction, call 2')
    expect(byPath('1.2').title).toBe('The Safe executes an embedded Safe transaction, with 2 calls and its signatures.')
    expect(byPath('1.2.2').callFields?.map(f => f.name)).toEqual(['operation', 'value'])
  })

  it.each([
    ['safeTxGas', { safeTxGas: 1n }],
    ['baseGas', { baseGas: 1n }],
    ['gasPrice', { gasPrice: 1n }],
    ['gasToken', { gasToken: DAI }],
    ['refundReceiver', { refundReceiver: '0x000000000000000000000000000000000000dEaD' as const }],
  ])('rates a gas refund in the embedded transaction high: %s', async (field, options) => {
    const { byPath } = await decodeBundle(options)
    const exec = byPath('1.2')
    expect(exec.riskLevel).toBe('high')
    expect(exec.warnings!.join(' ')).toContain('The embedded Safe transaction pays a gas refund from the Safe.')
    expect(exec.rows!.find(r => r.label === 'Gas refund')!.value).toContain(field)
  })

  it.each([
    ['outer multicall', { outer: '0xaa' as Hex }],
    ['morphoFlashLoan', { flashLoan: '0xbb' as Hex }],
    ['callback', { callback: '0xcc' as Hex }],
    ['execTransaction', { exec: '0xdd' as Hex }],
    ['adapter transfer', { transferOut: '0xff' as Hex }],
  ])('reports trailing calldata on the %s', async (_label, trailing) => {
    const { decoded, bundle, nodes } = await decodeBundle({ trailing })
    const marked = [decoded.main, ...nodes].filter(n => n.trailingCalldata !== undefined)
    expect(marked.length).toBeGreaterThan(0)
    expect(isCallFullyDecoded({ data: bundle.outer.data, custom: decoded, decoded: false })).toBe(false)
  })

  it('renders an unknown GeneralAdapter1 selector as not decoded, high risk', () => {
    const data = encodeFunctionData({
      abi: BUNDLER3_ABI,
      functionName: 'multicall',
      args: [[{ to: GENERAL_ADAPTER1_ADDRESS, data: '0x12345678', value: 0n, skipRevert: false, callbackHash: `0x${'00'.repeat(32)}` }]],
    })
    const decoded = decode(BUNDLER3_ADDRESS, data)
    expect(decoded.nested![0]!.name).toBe('not decoded')
    expect(decoded.nested![0]!.riskLevel).toBe('high')
    expect(decoded.main.riskLevel).toBe('high')
  })

  it('renders a call to an unknown target as not decoded, high risk', () => {
    const node = decodeCallTree(
      BUNDLER3_ADDRESS,
      encodeFunctionData({
        abi: BUNDLER3_ABI,
        functionName: 'multicall',
        args: [[{ to: '0x000000000000000000000000000000000000c0de', data: '0xabcdef01', value: 0n, skipRevert: false, callbackHash: `0x${'00'.repeat(32)}` }]],
      }),
      'ethereum'
    )
    expect(node.children![0]!.name).toBe('not decoded')
    expect(node.children![0]!.location).toBe('Step 1')
    expect(node.children![0]!.explanation).toContain('0x000000000000000000000000000000000000c0DE')
  })
})

describe('a delegatecall entry in the embedded transaction batch', () => {
  const entries = (target: Address) => [
    { to: DAI, data: transferData(RECIPIENT, 1n) },
    { to: target, data: '0x12345678' as Hex, operation: 1 },
  ]
  const helper = '0x000000000000000000000000000000000000d313' as Address

  it('states that MultiSendCallOnly rejects it, without a risk rating', async () => {
    const { byPath } = await decodeBundle({ embeddedCalls: entries(helper) })
    const entry = byPath('1.2.2')
    expect(entry.rows!.find(r => r.label === 'Operation')!.value).toBe(
      'delegatecall. MultiSendCallOnly rejects delegatecall entries. The transaction reverts.'
    )
    expect((entry.warnings ?? []).some(w => w.includes('delegatecalls'))).toBe(false)
  })

  it.each([
    ['the regular MultiSend v1.3.0', '0xA238CBeb142c10Ef7Ad8442C6D1f9E89e07e7761'],
    ['the regular MultiSend v1.4.1', '0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526'],
    ['an unknown batch contract', '0x00000000000000000000000000000000000ba7c4'],
  ])('rates it high under %s', async (_label, batch) => {
    const { byPath } = await decodeBundle({ embeddedCalls: entries(helper), batchContract: batch as Address })
    const entry = byPath('1.2.2')
    expect(entry.riskLevel).toBe('high')
    expect(entry.warnings!.join(' ')).toContain(
      '⚠️ The call is a delegatecall to the address in the Contract row. The address is not a known Safe library. ' +
        'A delegatecall gives the address full control of the Safe. Check the address before signing.'
    )
    expect(entry.target).toBe('0x000000000000000000000000000000000000D313')
  })
})

describe('callbackHash', () => {
  it('rates a callbackHash that does not match the flash-loan steps high', async () => {
    const wrong = `0x${'ab'.repeat(32)}` as Hex
    const { byPath, decoded, bundle } = await decodeBundle({ callbackHash: wrong })
    const loan = byPath('1')
    expect(loan.riskLevel).toBe('high')
    // Neither hash is shown. The warning states the mismatch.
    expect(loan.hashes ?? []).toEqual([])
    expect(loan.warnings!.join(' ')).toContain('The callbackHash of the step does not equal keccak256 of the flash loan steps.')
    expect(isCallFullyDecoded({ data: bundle.outer.data, custom: decoded, decoded: false })).toBe(false)
  })

  it('rates a callbackHash on any call other than a flash loan high', async () => {
    const other = '0xbadc0debadc0debadc0debadc0debadc0debadc0' as Address
    const { byPath } = await decodeBundle({
      extraOuterCalls: [{ to: other, data: transferData(RECIPIENT, 0n), value: 0n, skipRevert: false, callbackHash: `0x${'cd'.repeat(32)}` }],
    })
    const call = byPath('2')
    expect(call.riskLevel).toBe('high')
    expect(call.warnings!.join(' ')).toContain('The step has a non-zero callbackHash.')
    expect(call.callFields!.find(f => f.name === 'callbackHash')!.value).toBe(`0x${'cd'.repeat(32)}`)
    expect(treeFindings({ main: call }).high).toHaveLength(1)
  })

  it('accepts the callbackHash of a flash loan whose steps decode and hash to it', async () => {
    const { byPath } = await decodeBundle()
    expect(byPath('1').warnings ?? []).toEqual([])
  })
})

describe('a 1inch fill on its own', () => {
  it('decodes the order in plain words, with the Safe as the taker', async () => {
    const fill = await decodeFill()
    expect(fill.name).toBe('fillOrder')
    expect(fill.title).toBe(
      'The Safe fills a 1inch limit order. The Safe gives at most 250,500 DAI and receives at least 250,000 USDC per 250,500 DAI.'
    )
    expect(fill.rows).toEqual([
      { label: 'The Safe gives at most', value: '250,500 DAI' },
      { label: 'Minimum rate', value: '250,000 USDC per 250,500 DAI' },
      { label: 'Expires', value: '1 Jan 2030, 00:00 UTC' },
      { label: 'Allowed taker', value: SYNTHETIC_SAFE },
    ])
    const details = Object.fromEntries(fill.detailRows!.map(row => [row.label, row.value]))
    expect(details['DAI recipient']).toBe('the maker')
    expect(details['Partial fills']).toBe('not allowed')
    expect(details['Multiple fills']).toBe('not allowed')
    expect(details['Extension']).toBe('none')
    expect(fill.parameters.find(p => p.name === 'order.maker')!.value).toBe(MAKER)
  })

  it.each([
    ['Partial fills', 'allowed', makerTraitsFor(SYNTHETIC_SAFE, FUTURE_EXPIRY, { noPartial: false })],
    ['Multiple fills', 'allowed', makerTraitsFor(SYNTHETIC_SAFE, FUTURE_EXPIRY, { multiple: true })],
    ['Extension', 'present. The maker defines extra logic for the fill.', makerTraitsFor(SYNTHETIC_SAFE, FUTURE_EXPIRY, { extra: 1n << 249n })],
    ['Pre-interaction', 'present. The 1inch router calls a maker contract before the transfers.', makerTraitsFor(SYNTHETIC_SAFE, FUTURE_EXPIRY, { extra: 1n << 252n })],
    ['Post-interaction', 'present. The 1inch router calls a maker contract after the transfers.', makerTraitsFor(SYNTHETIC_SAFE, FUTURE_EXPIRY, { extra: 1n << 251n })],
    ['Permit2', 'set. The 1inch router transfers the maker asset with Permit2.', makerTraitsFor(SYNTHETIC_SAFE, FUTURE_EXPIRY, { extra: 1n << 248n })],
    ['Unwrap WETH', 'set. The maker receives ETH in place of WETH.', makerTraitsFor(SYNTHETIC_SAFE, FUTURE_EXPIRY, { extra: 1n << 247n })],
    ['Epoch check', "set. The 1inch router checks the order's epoch for the maker.", makerTraitsFor(SYNTHETIC_SAFE, FUTURE_EXPIRY, { extra: 1n << 250n })],
  ])('states the flag "%s" as "%s", without a warning or risk', async (label, value, makerTraits) => {
    const fill = await decodeFill({ makerTraits })
    // A flag that is set shows by default. Partial and multiple fills show in the details.
    const row = [...fill.rows!, ...fill.detailRows!].find(item => item.label === label)!
    expect(row.value).toBe(value)
    expect(fill.warnings ?? []).toEqual([])
    expect(fill.riskLevel).toBe('low')
  })

  it('states an expiry that has passed', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2031-01-01T00:00:00Z'))
    const fill = await decodeFill()
    expect(fill.rows!.find(row => row.label === 'Expires')!.value).toBe(
      '1 Jan 2030, 00:00 UTC. The date has passed. The 1inch router rejects the fill.'
    )
  })

  it('states an order reserved for another taker', async () => {
    const fill = await decodeFill({ makerTraits: makerTraitsFor('0x000000000000000000000000000000000000bEEF', FUTURE_EXPIRY) })
    expect(fill.rows!.find(row => row.label === 'Allowed taker')!.value).toBe(
      'an address that ends in the 80 bits 0x0000000000000000beef'
    )
    expect(fill.rows!.find(row => row.label === 'Note')!.value).toBe(
      'The address of the Safe does not end in these bits. The 1inch router rejects the fill.'
    )
  })

  it('decodes fillContractOrder', async () => {
    const fill = await decodeFill({ contractOrder: true })
    expect(fill.name).toBe('fillContractOrder')
    expect(fill.parameters.find(p => p.name === 'signature')).toBeDefined()
  })

  it('reports trailing calldata on a fill', async () => {
    const fill = await buildOneInchFill({ trailing: '0x01' })
    expect(decode(fill.to, fill.data).main.trailingCalldata).toBe('0x01')
  })

  it('is claimed by the top-level router decoder', async () => {
    const fill = await buildOneInchFill()
    const decoder = createOneInchRouterDecoder()
    expect(decoder.canDecode(ONEINCH_ROUTER_V6_ADDRESS, fill.data)).toBe(true)
    expect(decoder.decode(fill.data).main.name).toBe('fillOrder')
  })
})

describe('a UsdsPsmWrapper call on its own', () => {
  it('decodes sellGem and buyGem', () => {
    const decoder = createUsdsPsmWrapperDecoder()
    for (const functionName of ['sellGem', 'buyGem'] as const) {
      const data = buildPsmCall(functionName, SYNTHETIC_SAFE, 5_000_000n)
      expect(decoder.canDecode(USDS_PSM_WRAPPER_ADDRESS, data)).toBe(true)
      const result = decode(USDS_PSM_WRAPPER_ADDRESS, data)
      expect(result.main.name).toBe(functionName)
      expect(result.main.title).toBe(
        functionName === 'sellGem'
          ? 'The Safe sells 5 USDC to the Sky Peg Stability Module (PSM) for USDS.'
          : 'The Safe buys 5 USDC from the Sky Peg Stability Module (PSM) with USDS.'
      )
      expect(result.main.rows).toEqual(
        functionName === 'sellGem'
          ? [
              { label: 'USDC from', value: SYNTHETIC_SAFE },
              { label: 'USDS to', value: SYNTHETIC_SAFE },
            ]
          : [
              { label: 'USDS from', value: SYNTHETIC_SAFE },
              { label: 'USDC to', value: SYNTHETIC_SAFE },
            ]
      )
      expect(result.main.title).not.toContain('fee')
      expect(result.main.trailingCalldata).toBeUndefined()
    }
    const trailing = `${buildPsmCall('sellGem', SYNTHETIC_SAFE, 1n)}00` as Hex
    expect(decode(USDS_PSM_WRAPPER_ADDRESS, trailing).main.trailingCalldata).toBe('0x00')
  })

  it('does not claim an unsupported selector', () => {
    const data = encodeFunctionData({ abi: parseAbi(['function tin() view returns (uint256)']), functionName: 'tin' })
    expect(createUsdsPsmWrapperDecoder().canDecode(USDS_PSM_WRAPPER_ADDRESS, data)).toBe(false)
    void USDS_PSM_WRAPPER_ABI
  })
})

describe('a MultiSend batch without a Safe API decoding', () => {
  it('decodes every entry with built-in decoders', async () => {
    const fill = await buildOneInchFill()
    const batch = multiSendData([
      { to: DAI, data: encodeFunctionData({ abi: parseAbi(['function approve(address,uint256)']), functionName: 'approve', args: [ONEINCH_ROUTER_V6_ADDRESS, 1n] }) },
      { to: fill.to, data: fill.data },
      { to: USDS_PSM_WRAPPER_ADDRESS, data: buildPsmCall() },
    ])
    const entries = decodeMultiSend(batch)!
    const decoded = entries.map(e => decode(e.to as Address, e.data))
    expect(decoded.map(d => d.main.name)).toEqual(['approve', 'fillOrder', 'sellGem'])
    for (const [i, d] of decoded.entries()) {
      expect(treeFindings(d).high, `entry ${i + 1}`).toEqual([])
      expect(isCallFullyDecoded({ data: entries[i]!.data, custom: d, decoded: false })).toBe(true)
    }
  })

  it('returns undefined for a call no built-in decoder covers', () => {
    expect(decodeBuiltIn('0x000000000000000000000000000000000000c0DE', '0x12345678', 'ethereum')).toBeUndefined()
  })
})

describe('LockstakeEngine hope and nope', () => {
  if (!decoderRegistry.getDecoder('0xCe01C90dE7FD1bcFa39e237FE6D8D9F569e8A6a3', 'ethereum')) {
    decoderRegistry.register(new LockstakeEngineDecoder())
  }
  const LOCKSTAKE = '0xCe01C90dE7FD1bcFa39e237FE6D8D9F569e8A6a3' as Address
  const ABI = parseAbi([
    'function hope(address owner, uint256 index, address usr)',
    'function nope(address owner, uint256 index, address usr)',
  ])
  const call = (functionName: 'hope' | 'nope', usr: Address) =>
    decode(LOCKSTAKE, encodeFunctionData({ abi: ABI, functionName, args: [SYNTHETIC_SAFE, 7n, usr] })).main

  it('names a registered authorized address, with rows and the permission fact', () => {
    const hope = call('hope', BUNDLER3_ADDRESS)
    expect(hope.title).toBe('The Safe gives Morpho Bundler3 permission to manage LockstakeEngine position 7.')
    expect(hope.rows).toEqual([
      { label: 'Owner', value: SYNTHETIC_SAFE },
      { label: 'Position', value: '7' },
      { label: 'Authorized', value: BUNDLER3_ADDRESS },
    ])
    expect(hope.detailRows![0]!.value).toBe(
      'With the permission, the authorized address can call hope, nope, selectVoteDelegate, selectFarm, free, draw and getReward on the position.'
    )
    // A hope outside a batch has no matching nope, so it is high.
    expect(hope.riskLevel).toBe('high')
    const nope = call('nope', BUNDLER3_ADDRESS)
    expect(nope.title).toBe('The Safe removes the permission of Morpho Bundler3 to manage LockstakeEngine position 7.')
  })

  it('points to the Authorized row for an address outside the registry', () => {
    expect(call('hope', RECIPIENT).title).toBe(
      'The Safe gives the address in the Authorized row permission to manage LockstakeEngine position 7.'
    )
  })
})

describe('MCD Jug drip', () => {
  const JUG = '0x19c0976f590D67707E62397C87829d896Dc0f1F1' as Address
  const ABI = parseAbi(['function drip(bytes32 ilk) returns (uint256 rate)'])
  const ILK = '0x4554482d41000000000000000000000000000000000000000000000000000000' as Hex // "ETH-A"

  it('decodes the collateral type to its label, without a risk rating', () => {
    const drip = decode(JUG, encodeFunctionData({ abi: ABI, functionName: 'drip', args: [ILK] })).main
    expect(drip.title).toBe('The Safe updates the accrued stability fee of the ETH-A collateral type in the MCD Jug.')
    expect(drip.rows).toEqual([{ label: 'Collateral type', value: 'ETH-A' }])
    expect(drip.detailRows![0]).toEqual({ label: 'Collateral type (bytes32)', value: ILK })
    expect(drip.warnings ?? []).toEqual([])
    expect(treeFindings(drip ? { main: drip } : null).high).toEqual([])
  })

  it('decodes drip as a Bundler3 step, with Morpho Bundler3 as the subject', () => {
    const data = encodeFunctionData({
      abi: BUNDLER3_ABI,
      functionName: 'multicall',
      args: [[{ to: JUG, data: encodeFunctionData({ abi: ABI, functionName: 'drip', args: [ILK] }), value: 0n, skipRevert: false, callbackHash: `0x${'00'.repeat(32)}` }]],
    })
    expect(decode(BUNDLER3_ADDRESS, data).nested![0]!.title).toBe(
      'Morpho Bundler3 updates the accrued stability fee of the ETH-A collateral type in the MCD Jug.'
    )
  })
})

describe('a hope in a MultiSend batch', () => {
  const LOCKSTAKE = '0xCe01C90dE7FD1bcFa39e237FE6D8D9F569e8A6a3' as Address
  if (!decoderRegistry.getDecoder(LOCKSTAKE, 'ethereum')) decoderRegistry.register(new LockstakeEngineDecoder())
  const ABI = parseAbi([
    'function hope(address owner, uint256 index, address usr)',
    'function nope(address owner, uint256 index, address usr)',
  ])
  const permission = (functionName: 'hope' | 'nope', index = 7n, usr: Address = BUNDLER3_ADDRESS) => ({
    to: LOCKSTAKE,
    data: encodeFunctionData({ abi: ABI, functionName, args: [SYNTHETIC_SAFE, index, usr] }),
  })
  const HIGH =
    '⚠️ The Safe gives Morpho Bundler3 permission to manage LockstakeEngine position 7. No later call in this batch ' +
    'removes the permission. Ask the proposer why before signing.'

  /** Decode each entry as the CLI and the UI do, then rate the hopes of the batch. */
  function batch(entries: Array<{ to: Address; data: Hex }>): DecodedFunction[] {
    const nodes = entries.map(entry => decode(entry.to, entry.data).main)
    resolveHopeInBatch(entries.map((entry, i) => ({ to: entry.to, node: nodes[i] })))
    return nodes
  }

  it('is a neutral fact when a later call removes the same permission', () => {
    const [hope] = batch([permission('hope'), { to: DAI, data: transferData(RECIPIENT, 1n) }, permission('nope')])
    expect(hope!.riskLevel).toBe('none')
    expect(hope!.warnings).toEqual([])
    expect(hope!.title).toBe('The Safe gives Morpho Bundler3 permission to manage LockstakeEngine position 7.')
  })

  it('is high without a nope', () => {
    const [hope] = batch([permission('hope')])
    expect(hope!.riskLevel).toBe('high')
    expect(hope!.warnings).toEqual([HIGH])
  })

  it.each([
    ['another position', permission('nope', 8n)],
    ['another address', permission('nope', 7n, RECIPIENT)],
  ])('is high when the nope names %s', (_label, nope) => {
    expect(batch([permission('hope'), nope])[0]!.riskLevel).toBe('high')
  })

  it('is high when the nope comes before the hope', () => {
    expect(batch([permission('nope'), permission('hope')])[1]!.riskLevel).toBe('high')
  })

  it('is high when the nope is only inside a Bundler3 step', () => {
    const nope = permission('nope')
    const bundle = {
      to: BUNDLER3_ADDRESS,
      data: encodeFunctionData({
        abi: BUNDLER3_ABI,
        functionName: 'multicall',
        args: [[{ to: nope.to, data: nope.data, value: 0n, skipRevert: true, callbackHash: `0x${'00'.repeat(32)}` }]],
      }),
    }
    expect(batch([permission('hope'), bundle])[0]!.riskLevel).toBe('high')
  })

  it('applies the same rule to the batch of an embedded Safe transaction', async () => {
    const { byPath } = await decodeBundle({ embeddedCalls: [permission('hope'), permission('nope')] })
    expect(byPath('1.2.1').riskLevel).toBe('none')
    expect(byPath('1.2').riskLevel).not.toBe('high')
    const alone = await decodeBundle({ embeddedCalls: [permission('hope'), { to: DAI, data: transferData(RECIPIENT, 1n) }] })
    expect(alone.byPath('1.2.1').riskLevel).toBe('high')
  })
})

describe('a GeneralAdapter1 transfer of type(uint256).max', () => {
  const MAX = (1n << 256n) - 1n
  const step = (functionName: 'erc20Transfer' | 'erc20TransferFrom') =>
    decode(
      BUNDLER3_ADDRESS,
      encodeFunctionData({
        abi: BUNDLER3_ABI,
        functionName: 'multicall',
        args: [
          [
            {
              to: GENERAL_ADAPTER1_ADDRESS,
              data: encodeFunctionData({ abi: GENERAL_ADAPTER1_ABI, functionName, args: [USDC, RECIPIENT, MAX] }),
              value: 0n,
              skipRevert: false,
              callbackHash: `0x${'00'.repeat(32)}`,
            },
          ],
        ],
      })
    ).nested![0]!

  it('names the whole balance of the Bundler3 sender for erc20TransferFrom', () => {
    // GeneralAdapter1 reads balanceOf(initiator) for type(uint256).max.
    expect(step('erc20TransferFrom').title).toBe(
      'GeneralAdapter1 transfers the whole USDC balance of the Safe to the address in the To row.'
    )
  })

  it('names the whole balance of GeneralAdapter1 for erc20Transfer', () => {
    expect(step('erc20Transfer').title).toBe(
      'GeneralAdapter1 transfers the whole USDC balance of GeneralAdapter1 to the address in the To row.'
    )
  })
})

describe('a LockstakeEngine multicall that opens, locks, delegates and stakes', () => {
  const LOCKSTAKE = '0xCe01C90dE7FD1bcFa39e237FE6D8D9F569e8A6a3' as Address
  if (!decoderRegistry.getDecoder(LOCKSTAKE, 'ethereum')) decoderRegistry.register(new LockstakeEngineDecoder())
  const ABI = parseAbi([
    'function open(uint256 index) returns (address urn)',
    'function lock(address owner, uint256 index, uint256 wad, uint16 ref)',
    'function selectVoteDelegate(address owner, uint256 index, address voteDelegate)',
    'function selectFarm(address owner, uint256 index, address farm, uint16 ref)',
    'function multicall(bytes[] data) returns (bytes[] results)',
  ])
  const DELEGATE = '0x00000000000000000000000000000000000de1e9' as Address
  const FARM = '0x38E4254bD82ED5Ee97CD1C4278FAae748d998865' as Address
  const data = encodeFunctionData({
    abi: ABI,
    functionName: 'multicall',
    args: [
      [
        encodeFunctionData({ abi: ABI, functionName: 'open', args: [7n] }),
        encodeFunctionData({ abi: ABI, functionName: 'lock', args: [SYNTHETIC_SAFE, 7n, 1000n * 10n ** 18n, 0] }),
        encodeFunctionData({ abi: ABI, functionName: 'selectVoteDelegate', args: [SYNTHETIC_SAFE, 7n, DELEGATE] }),
        encodeFunctionData({ abi: ABI, functionName: 'selectFarm', args: [SYNTHETIC_SAFE, 7n, FARM, 0] }),
      ],
    ],
  })

  it('titles each call and states the delegate and the farm in rows', () => {
    const decoded = decode(LOCKSTAKE, data)
    const [open, lock, delegate, farm] = decoded.nested!
    expect(open!.title).toBe('The Safe opens LockstakeEngine position 7.')
    expect(open!.rows).toEqual([
      { label: 'Owner', value: SYNTHETIC_SAFE },
      { label: 'Position', value: '7' },
    ])
    expect(lock!.title).toBe('The Safe locks 1,000 SKY in LockstakeEngine position 7.')
    expect(delegate!.title).toBe('The Safe selects a vote delegate for LockstakeEngine position 7.')
    expect(delegate!.rows).toEqual([
      { label: 'Owner', value: SYNTHETIC_SAFE },
      { label: 'Position', value: '7' },
      { label: 'Vote delegate', value: DELEGATE },
    ])
    expect(farm!.title).toBe('The Safe selects a staking farm for LockstakeEngine position 7.')
    expect(farm!.rows!.find(row => row.label === 'Farm')!.value).toBe(FARM)
  })

  it('does not count a risk level without a warning as a finding', () => {
    const decoded = decode(LOCKSTAKE, data)
    expect(decoded.nested![2]!.riskLevel).toBe('medium')
    expect(decoded.nested![2]!.warnings ?? []).toEqual([])
    expect(treeFindings(decoded)).toEqual({ high: [], medium: [] })
    const single = decode(LOCKSTAKE, encodeFunctionData({ abi: ABI, functionName: 'selectVoteDelegate', args: [SYNTHETIC_SAFE, 7n, DELEGATE] }))
    expect(treeFindings(single)).toEqual({ high: [], medium: [] })
  })

  it('removes the delegate and the farm with the zero address', () => {
    const zero = '0x0000000000000000000000000000000000000000' as Address
    const delegate = decode(LOCKSTAKE, encodeFunctionData({ abi: ABI, functionName: 'selectVoteDelegate', args: [SYNTHETIC_SAFE, 7n, zero] })).main
    expect(delegate.title).toBe('The Safe removes the vote delegate of LockstakeEngine position 7.')
    const farm = decode(LOCKSTAKE, encodeFunctionData({ abi: ABI, functionName: 'selectFarm', args: [SYNTHETIC_SAFE, 7n, zero, 0] })).main
    expect(farm.title).toBe('The Safe removes the staking farm of LockstakeEngine position 7.')
  })
})

describe('a 1inch fill by making amount', () => {
  it('states an upper bound and a maximum rate', async () => {
    // takerTraits bit 255 set: amount is the making amount. The threshold is the
    // maximum taking amount per that making amount.
    const fill = await decodeFill({ takerTraits: (1n << 255n) | (251_000n * 10n ** 18n) })
    expect(fill.title).toMatch(/^The Safe fills a 1inch limit order\. The Safe receives at most .+ USDC and gives at most 251,000 DAI per .+ USDC\.$/)
    expect(fill.rows!.map(row => row.label)).toEqual(['The Safe receives at most', 'Maximum rate', 'Expires', 'Allowed taker'])
  })
})

describe('the multiSend calldata of an embedded Safe transaction', () => {
  const exec = (inner: Hex) =>
    encodeFunctionData({
      abi: SAFE_EXEC_TRANSACTION_ABI,
      functionName: 'execTransaction',
      args: [
        '0x40A2aCCbd92BCA938b02010E17A5b8929b49130D',
        0n,
        inner,
        1,
        0n,
        0n,
        0n,
        '0x0000000000000000000000000000000000000000',
        '0x0000000000000000000000000000000000000000',
        `0x${'11'.repeat(65)}`,
      ],
    })
  const batch = multiSendData([{ to: DAI, data: transferData(RECIPIENT, 1n) }])

  it('reports bytes after the encoded batch as trailing calldata', () => {
    expect(parseMultiSendStrict(`${batch}00` as Hex)).toMatchObject({ ok: true, trailing: '0x00' })
    const decoded = decode(SYNTHETIC_SAFE, exec(`${batch}00` as Hex))
    expect(decoded.main.trailingCalldata).toBe('0x00')
    expect(decoded.main.riskLevel).toBe('medium')
    expect(isCallFullyDecoded({ data: exec(`${batch}00` as Hex), custom: decoded, decoded: false })).toBe(false)
  })

  it('leaves an exact batch unmarked', () => {
    expect(parseMultiSendStrict(batch)).toMatchObject({ ok: true })
    expect((parseMultiSendStrict(batch) as { trailing?: Hex }).trailing).toBeUndefined()
    expect(decode(SYNTHETIC_SAFE, exec(batch)).main.trailingCalldata).toBeUndefined()
  })
})
