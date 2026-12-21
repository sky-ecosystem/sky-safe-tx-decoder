/**
 * Tests for the StUsdsRateSetter decoder
 */

import { describe, it, expect } from 'vitest';
import type { Hex } from 'viem';
import { encodeFunctionData, parseAbi, stringToHex } from 'viem';
import { StUsdsRateSetterDecoder } from './stusds-rate-setter.js';
import { isCallFullyDecoded } from '../utils/forwarded-calls.js';
import type { DecodedFunction } from './types.js';

const ADDRESS = '0x30784615252B13E1DbE2bDf598627eaC297Bf4C5';

/** set(strBps=625, dutyBps=700, line=500,000,000 RAD, cap=500,000,000e18) */
const SET_CALLDATA: Hex =
  '0x606ce3bf' +
  '0000000000000000000000000000000000000000000000000000000000000271' +
  '00000000000000000000000000000000000000000000000000000000000002bc' +
  '000000000000000000053861e2053273628ccc8485b2fb3ec920000000000000' +
  '0000000000000000000000000000000000000000019d971e4fe8401e74000000';

const USR = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';
const RAD = 10n ** 45n;
const WAD = 10n ** 18n;

const ABI = parseAbi([
  'function file(bytes32 what, uint256 data)',
  'function file(bytes32 id, bytes32 what, uint256 data)',
  'function rely(address usr)',
  'function deny(address usr)',
  'function kiss(address usr)',
  'function diss(address usr)',
]);

const b32 = (text: string): Hex => stringToHex(text, { size: 32 });
const encode = (functionName: string, args: readonly unknown[]): Hex =>
  encodeFunctionData({ abi: ABI, functionName, args } as never);

function row(main: DecodedFunction, label: string): string | undefined {
  return main.rows?.find(r => r.label === label)?.value;
}

describe('StUsdsRateSetterDecoder', () => {
  const decoder = new StUsdsRateSetterDecoder();

  describe('canDecode', () => {
    it('should accept its own contract address', () => {
      expect(decoder.canDecode(ADDRESS, SET_CALLDATA)).toBe(true);
    });

    it('should reject any other contract address', () => {
      expect(decoder.canDecode('0x36B072ed8AFE665E3Aa6DaBa79Decbec63752b22', SET_CALLDATA)).toBe(false);
    });
  });

  describe('set(uint256,uint256,uint256,uint256)', () => {
    it('should title the call and give one row per value, in readable units', () => {
      const { main } = decoder.decode(SET_CALLDATA);

      expect(main.signature).toBe('set(uint256,uint256,uint256,uint256)');
      expect(main.title).toBe('The sender sets the stUSDS savings rate, stability fee, debt ceiling and supply cap.');
      expect(main.rows).toEqual([
        { label: 'Savings rate', value: '6.25% (625 bps)' },
        { label: 'Stability fee', value: '7% (700 bps)' },
        { label: 'Debt ceiling', value: '500,000,000 USDS' },
        { label: 'Supply cap', value: '500,000,000 USDS' },
      ]);
      expect(main.warnings).toBeUndefined();
      expect(main.riskLevel).toBe('low');
    });

    it('should keep the raw values in the parameters, without a drip note', () => {
      const { main } = decoder.decode(SET_CALLDATA);
      expect(main.parameters.map(p => [p.name, p.value])).toEqual([
        ['strBps', 625n],
        ['dutyBps', 700n],
        ['line', 500_000_000n * RAD],
        ['cap', 500_000_000n * WAD],
      ]);
      expect(main.detailRows?.some(r => r.label === 'Drip')).toBe(false);
    });

    it('should show a fraction of the debt ceiling exactly', () => {
      const data = encodeFunctionData({
        abi: parseAbi(['function set(uint256 strBps, uint256 dutyBps, uint256 line, uint256 cap)']),
        functionName: 'set',
        args: [0n, 0n, RAD + RAD / 2n, WAD / 4n],
      });
      const { main } = decoder.decode(data);
      expect(row(main, 'Debt ceiling')).toBe('1.5 USDS');
      expect(row(main, 'Supply cap')).toBe('0.25 USDS');
    });
  });

  describe('file', () => {
    it('should state a per-id bound in plain words, in bps', () => {
      const { main } = decoder.decode(encode('file', [b32('STR'), b32('max'), 2000n]));
      expect(main.title).toBe('The sender sets the maximum for STR in the stUSDS rate setter to 2,000 bps.');
      expect(main.rows).toEqual([]);
      expect(main.warnings).toBeUndefined();
    });

    it('should state bad as halt and resume', () => {
      expect(decoder.decode(encode('file', [b32('bad'), 1n])).main.title).toBe('The sender halts the stUSDS rate setter.');
      expect(decoder.decode(encode('file', [b32('bad'), 0n])).main.title).toBe('The sender resumes the stUSDS rate setter.');
    });

    it('should state tau in seconds', () => {
      expect(decoder.decode(encode('file', [b32('tau'), 57_600n])).main.title).toBe(
        'The sender sets the minimum time between stUSDS rate setter set calls to 57,600 seconds.'
      );
    });

    it('should state maxLine in USDS from RAD, with the raw value in a row', () => {
      const { main } = decoder.decode(encode('file', [b32('maxLine'), 1_000_000_000n * RAD]));
      expect(main.title).toBe(
        'The sender sets the maximum debt ceiling for stUSDS rate setter set calls to 1,000,000,000 USDS.'
      );
      expect(row(main, 'Value (RAD, 45 decimals)')).toBe((1_000_000_000n * RAD).toString());
    });

    it('should state maxCap in USDS from wad, with the raw value in a row', () => {
      const { main } = decoder.decode(encode('file', [b32('maxCap'), 1_000_000_000n * WAD]));
      expect(main.title).toBe(
        'The sender sets the maximum supply cap for stUSDS rate setter set calls to 1,000,000,000 USDS.'
      );
      expect(row(main, 'Value (wad, 18 decimals)')).toBe((1_000_000_000n * WAD).toString());
    });

    it('should state an unknown parameter as a fact, with the raw value and no warning', () => {
      const { main } = decoder.decode(encode('file', [b32('hop'), 7n]));
      expect(main.title).toBe('The sender sets the parameter hop in the stUSDS rate setter.');
      expect(main.rows).toEqual([
        { label: 'Value', value: '7' },
        { label: 'Parameter', value: 'hop is not a known stUSDS rate setter parameter.' },
      ]);
      expect(main.warnings).toBeUndefined();
    });

    it('should state a halt flag other than 0 or 1 as a fact', () => {
      const { main } = decoder.decode(encode('file', [b32('bad'), 2n]));
      expect(main.rows).toEqual([{ label: 'Value', value: '2. A halt flag is 0 or 1.' }]);
    });

    it('should state an unknown parameter that is not ASCII by its bytes32 row', () => {
      const what = `0x${'ff'.repeat(32)}` as Hex;
      const { main } = decoder.decode(encode('file', [what, 1n]));
      expect(main.title).toBe('The sender sets the parameter in the Parameter row in the stUSDS rate setter.');
      expect(main.rows).toEqual([
        { label: 'Parameter', value: what },
        { label: 'Value', value: '1' },
        { label: 'Parameter name', value: 'The bytes32 is not ASCII text. It is not a known stUSDS rate setter parameter.' },
      ]);
    });
  });

  describe('rely, deny, kiss and diss', () => {
    it('should state each change as a fact, with the address in a row and no warning', () => {
      const cases: Array<[string, string]> = [
        ['rely', 'The sender grants admin rights over the stUSDS rate setter to the address in the Address row.'],
        ['deny', 'The sender removes admin rights over the stUSDS rate setter from the address in the Address row.'],
        ['kiss', 'The sender allows the address in the Address row to call set on the stUSDS rate setter.'],
        ['diss', 'The sender stops the address in the Address row from calling set on the stUSDS rate setter.'],
      ];
      for (const [name, title] of cases) {
        const { main } = decoder.decode(encode(name, [USR]));
        expect(main.title).toBe(title);
        expect(main.rows).toEqual([{ label: 'Address', value: USR }]);
        expect(main.warnings).toBeUndefined();
        expect(main.riskLevel).toBe('low');
      }
    });
  });

  describe('re-encode self-check', () => {
    it('should mark the trailing bytes, so the CLI withholds its all-clear', () => {
      const data = (SET_CALLDATA + 'deadbeef') as Hex;
      const result = decoder.decode(data);

      expect(result.main.trailingCalldata).toBe('0xdeadbeef');
      expect(row(result.main, 'Extra calldata')).toBe('0xdeadbeef');
      expect(result.generalWarnings).toBeUndefined();
      expect(result.main.riskLevel).toBe('medium');
      expect(isCallFullyDecoded({ data, custom: result, decoded: false })).toBe(false);
    });

    it('should hard-fail a non-canonical address by the structured flag', () => {
      // A non-zero byte above the 20-byte address: viem reads the low 20
      // bytes, so the decoded call re-encodes to different bytes.
      const clean = encode('rely', [USR]);
      const dirty = (clean.slice(0, 10) + '01' + clean.slice(12)) as Hex;
      const result = decoder.decode(dirty);

      expect(result.main.reencodeFailure).toBe('mismatch');
      expect(result.main.riskLevel).toBe('high');
      expect(result.generalWarnings).toHaveLength(1);
    });
  });
});
