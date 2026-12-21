/**
 * Tests for the LockstakeEngine decoder's re-encode self-check.
 *
 * viem's decoder ignores bytes past the end of the encoded arguments. Without
 * a re-encode check, a call with appended bytes renders as an ordinary call.
 */

import { describe, it, expect } from 'vitest';
import type { Hex } from 'viem';
import { encodeFunctionData, parseAbi } from 'viem';
import { LockstakeEngineDecoder } from './lockstake-engine.js';
import { isCallFullyDecoded } from '../utils/forwarded-calls.js';
import { decodeBuiltIn } from './call-tree.js';
import { decoderRegistry } from './registry.js';
import { REENCODE_MISMATCH_WARNING } from './sky-common.js';
import { treeFindings } from './tree-common.js';

const ABI = parseAbi([
  'function hope(address owner, uint256 index, address usr)',
  'function multicall(bytes[] data) returns (bytes[] results)',
]);

const HOPE = encodeFunctionData({
  abi: ABI,
  functionName: 'hope',
  args: ['0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26', 0n, '0x000000000000000000000000000000000000dEaD'],
});

const decoder = new LockstakeEngineDecoder();

describe('LockstakeEngineDecoder re-encode self-check', () => {
  it('leaves an exact call unmarked', () => {
    const result = decoder.decode(HOPE);
    expect(result.main.name).toBe('hope');
    expect(result.main.trailingCalldata).toBeUndefined();
  });

  it('marks trailing bytes on a single call, so the CLI withholds its all-clear', () => {
    const data = `${HOPE}00` as Hex;
    const result = decoder.decode(data);

    expect(result.main.name).toBe('hope');
    expect(result.main.trailingCalldata).toBe('0x00');
    expect(result.main.warnings!.join(' ')).toContain('1 byte after the decoded parameters');
    expect(result.main.rows).toContainEqual({ label: 'Extra calldata', value: '0x00' });
    expect(isCallFullyDecoded({ data, custom: result, decoded: false })).toBe(false);
  });

  it('marks trailing bytes inside a nested multicall entry', () => {
    const data = encodeFunctionData({ abi: ABI, functionName: 'multicall', args: [[HOPE, `${HOPE}ff`]] });
    const result = decoder.decode(data);

    expect(result.main.trailingCalldata).toBeUndefined();
    expect(result.nested!.map((call) => call.trailingCalldata)).toEqual([undefined, '0xff']);
    expect(isCallFullyDecoded({ data, custom: result, decoded: false })).toBe(false);
  });

  it('marks trailing bytes after the multicall arguments', () => {
    const clean = encodeFunctionData({ abi: ABI, functionName: 'multicall', args: [[HOPE]] });
    const data = `${clean}deadbeef` as Hex;
    const result = decoder.decode(data);

    expect(result.main.trailingCalldata).toBe('0xdeadbeef');
    expect(isCallFullyDecoded({ data, custom: result, decoded: false })).toBe(false);
  });

  it('keeps the multicall decoding, which has no title, and puts the extra bytes in a row', () => {
    // The multicall summary has no plain title. The renderers show its rows
    // too, so the bytes appear in full.
    const clean = encodeFunctionData({ abi: ABI, functionName: 'multicall', args: [[HOPE]] });
    const result = decoder.decode(`${clean}cafe` as Hex);

    expect(result.main.title).toBeUndefined();
    expect(result.main.name).toBe('multicall');
    expect(result.main.rows).toEqual([{ label: 'Extra calldata', value: '0xcafe' }]);
    expect(result.nested).toHaveLength(1);
  });

  it('withholds the multicall decoding and its nested calls on a mismatch', () => {
    // A non-canonical encoding: the array offset moves from 0x20 to 0x40 with
    // a padding word. viem decodes the same calls, and the re-encoding is the
    // canonical layout.
    const clean = encodeFunctionData({ abi: ABI, functionName: 'multicall', args: [[HOPE]] });
    const dirty = `${clean.slice(0, 10)}${'0'.repeat(62)}40${'0'.repeat(64)}${clean.slice(74)}` as Hex;
    const result = decoder.decode(dirty);

    expect(result.main.title).toBe('Not decoded. The calldata is malformed.');
    expect(result.main.rows).toEqual([
      { label: 'Function', value: 'multicall(bytes[])' },
      { label: 'Standard encoding', value: clean },
      { label: 'Raw calldata', value: dirty },
    ]);
    expect(result.main.parameters).toEqual([]);
    expect(result.nested).toBeUndefined();
    expect(result.main.riskLevel).toBe('high');
    expect(result.generalWarnings).toEqual(result.main.warnings);
  });

  it('counts a malformed multicall entry once, on the entry, inside an embedded Safe transaction', () => {
    decoderRegistry.register(new LockstakeEngineDecoder());
    const dirtyHope = `${HOPE.slice(0, 10)}ff${HOPE.slice(12)}` as Hex;
    const multicall = encodeFunctionData({ abi: ABI, functionName: 'multicall', args: [[HOPE, dirtyHope]] });
    const EXEC = parseAbi([
      'function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures)',
    ]);
    const ZERO = '0x0000000000000000000000000000000000000000';
    const exec = encodeFunctionData({
      abi: EXEC,
      functionName: 'execTransaction',
      args: ['0xCe01C90dE7FD1bcFa39e237FE6D8D9F569e8A6a3', 0n, multicall, 0, 0n, 0n, 0n, ZERO, ZERO, '0x'],
    });
    const SAFE = '0xfeEDfaCeFeEdFaceFEedFACefEEDFaCEfEeDfAce';
    const decoded = decodeBuiltIn('0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe', exec, 'ethereum', { executor: SAFE, safe: SAFE })!;

    // The well-formed hope also carries its own permission warning. The
    // malformed-calldata warning appears once, on the malformed entry.
    const carriers = treeFindings(decoded).high.filter(node => node.warnings?.includes(REENCODE_MISMATCH_WARNING));
    expect(carriers).toHaveLength(1);
    expect(carriers[0]!.reencodeFailure).toBe('mismatch');
    const engine = decoded.nested![0]!;
    expect(engine.name).toBe('multicall');
    expect(engine.warnings ?? []).not.toContain(REENCODE_MISMATCH_WARNING);
  });
});
