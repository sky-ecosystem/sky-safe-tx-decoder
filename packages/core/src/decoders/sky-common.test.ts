/**
 * Tests for the shared re-encode check and the rate formatting.
 *
 * The hard-failure tests read the structured result (`status`,
 * `reencodeFailure`, `riskLevel`, `generalWarnings`), never the warning text,
 * so a change of wording cannot weaken them.
 */

import { describe, it, expect } from 'vitest';
import type { Hex } from 'viem';
import { encodeFunctionData, parseAbi } from 'viem';
import { applyReencode, bpsRate, bpsToPercent, checkReencode, singleCallResult } from './sky-common.js';
import type { DecodedFunction } from './types.js';

const ABI = parseAbi(['function rely(address usr)']);
const USR = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const CLEAN = encodeFunctionData({ abi: ABI, functionName: 'rely', args: [USR] });
/** A non-zero byte above the 20-byte address. It decodes to the same address and re-encodes differently. */
const DIRTY = (CLEAN.slice(0, 10) + '01' + CLEAN.slice(12)) as Hex;

const node = (): DecodedFunction => ({
  name: 'rely',
  signature: 'rely(address)',
  parameters: [],
  explanation: '',
  title: 'The sender grants admin rights.',
  riskLevel: 'low',
});

describe('checkReencode', () => {
  it('reports an exact match with nothing to add', () => {
    const check = checkReencode(ABI, 'rely', [USR], CLEAN);
    expect(check.status).toBe('exact');
    expect(check.warnings).toEqual([]);
    expect(check.rows).toEqual([]);
  });

  it('reports a mismatch with both byte sequences in rows', () => {
    const check = checkReencode(ABI, 'rely', [USR], DIRTY);
    expect(check.status).toBe('mismatch');
    expect(check.rows).toEqual([
      { label: 'Standard encoding', value: CLEAN },
      { label: 'Raw calldata', value: DIRTY },
    ]);
    expect(check.warnings.join(' ')).not.toMatch(/0x[0-9a-f]/i);
  });

  it('reports trailing bytes with the bytes in a row', () => {
    const check = checkReencode(ABI, 'rely', [USR], `${CLEAN}abcd` as Hex);
    expect(check.status).toBe('trailing');
    expect(check.rows).toEqual([{ label: 'Extra calldata', value: '0xabcd' }]);
  });

  it('reports a check that cannot run as unverifiable, with the error in a row', () => {
    const check = checkReencode(ABI, 'rely', ['not an address'], CLEAN);
    expect(check.status).toBe('unverifiable');
    // The encoder's message is not shown: it can quote the decoded values.
    expect(check.rows).toEqual([{ label: 'Error', value: 'The decoded parameters do not encode.' }]);
  });
});

describe('applyReencode and singleCallResult', () => {
  it('rates a mismatch high, flags it, and raises a general warning', () => {
    const result = singleCallResult(node(), checkReencode(ABI, 'rely', [USR], DIRTY));
    expect(result.main.riskLevel).toBe('high');
    expect(result.main.reencodeFailure).toBe('mismatch');
    expect(result.generalWarnings).toHaveLength(1);
    expect(result.main.warnings).toEqual(result.generalWarnings);
  });

  it('rates trailing bytes medium without a general warning', () => {
    const result = singleCallResult(node(), checkReencode(ABI, 'rely', [USR], `${CLEAN}ab` as Hex));
    expect(result.main.riskLevel).toBe('medium');
    expect(result.main.trailingCalldata).toBe('0xab');
    expect(result.main.reencodeFailure).toBeUndefined();
    expect(result.generalWarnings).toBeUndefined();
  });

  it('leaves an exact call unchanged', () => {
    const fn = applyReencode(node(), checkReencode(ABI, 'rely', [USR], CLEAN));
    expect(fn.riskLevel).toBe('low');
    expect(fn.warnings).toBeUndefined();
    expect(fn.rows).toBeUndefined();
  });
});

describe('bpsToPercent and bpsRate', () => {
  it('states the percentage exactly, with trailing zeros removed', () => {
    expect(bpsToPercent(450n)).toBe('4.5%');
    expect(bpsToPercent(352n)).toBe('3.52%');
    expect(bpsToPercent(1500n)).toBe('15%');
    expect(bpsToPercent(0n)).toBe('0%');
    expect(bpsToPercent(5n)).toBe('0.05%');
  });

  it('adds the basis points', () => {
    expect(bpsRate(450n)).toBe('4.5% (450 bps)');
    expect(bpsRate(12_345n)).toBe('123.45% (12,345 bps)');
  });
});
