/**
 * Tests for the SPBEAM decoder
 *
 * The `set` fixture is the real calldata from Safe
 * 0xe1c6f81D0c3CD570A77813b81AA064c5fff80309 nonce 37 on Ethereum mainnet
 * (safeTxHash 0xc3dd5d5397a60211ff1cdd165bd4b9ba95172b5178be2fb603ca4212eabc393f).
 */

import { describe, it, expect } from 'vitest';
import type { Hex } from 'viem';
import { encodeFunctionData, parseAbi, stringToHex } from 'viem';
import { SPBEAMDecoder } from './spbeam.js';
import { isCallFullyDecoded } from '../utils/forwarded-calls.js';
import { decodeBuiltIn } from './call-tree.js';
import { decoderRegistry } from './registry.js';
import type { DecodedFunction } from './types.js';

const SPBEAM_ADDRESS = '0x36B072ed8AFE665E3Aa6DaBa79Decbec63752b22';

/** Real mainnet calldata: set() with 9 rate updates */
const SET_CALLDATA: Hex =
  '0x474d857f' +
  '0000000000000000000000000000000000000000000000000000000000000020' +
  '0000000000000000000000000000000000000000000000000000000000000009' +
  '4554482d41000000000000000000000000000000000000000000000000000000' +
  '00000000000000000000000000000000000000000000000000000000000003b6' +
  '4554482d42000000000000000000000000000000000000000000000000000000' +
  '00000000000000000000000000000000000000000000000000000000000003e8' +
  '4554482d43000000000000000000000000000000000000000000000000000000' +
  '000000000000000000000000000000000000000000000000000000000000039d' +
  '5353520000000000000000000000000000000000000000000000000000000000' +
  '0000000000000000000000000000000000000000000000000000000000000160' +
  '574254432d410000000000000000000000000000000000000000000000000000' +
  '00000000000000000000000000000000000000000000000000000000000005aa' +
  '574254432d420000000000000000000000000000000000000000000000000000' +
  '00000000000000000000000000000000000000000000000000000000000005dc' +
  '574254432d430000000000000000000000000000000000000000000000000000' +
  '0000000000000000000000000000000000000000000000000000000000000591' +
  '5753544554482d41000000000000000000000000000000000000000000000000' +
  '000000000000000000000000000000000000000000000000000000000000041a' +
  '5753544554482d42000000000000000000000000000000000000000000000000' +
  '0000000000000000000000000000000000000000000000000000000000000401';

const SAFE = '0xfeEDfaCeFeEdFaceFEedFACefEEDFaCEfEeDfAce';
const USR = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045';

const ABI = parseAbi([
  'function set((bytes32 id, uint256 bps)[] updates)',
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
const set = (updates: Array<[string, bigint]>): Hex =>
  encode('set', [updates.map(([id, bps]) => ({ id: b32(id), bps }))]);

function row(main: DecodedFunction, label: string): string | undefined {
  return main.rows?.find(r => r.label === label)?.value;
}

describe('SPBEAMDecoder', () => {
  const decoder = new SPBEAMDecoder();

  describe('canDecode', () => {
    it('should accept its own contract address', () => {
      expect(decoder.canDecode(SPBEAM_ADDRESS, SET_CALLDATA)).toBe(true);
    });

    it('should accept a checksum-insensitive address match', () => {
      expect(decoder.canDecode(SPBEAM_ADDRESS.toLowerCase() as Hex, SET_CALLDATA)).toBe(true);
    });

    it('should reject any other contract address', () => {
      expect(decoder.canDecode('0xCe01C90dE7FD1bcFa39e237FE6D8D9F569e8A6a3', SET_CALLDATA)).toBe(false);
    });

    it('should reject data with no selector', () => {
      expect(decoder.canDecode(SPBEAM_ADDRESS, '0x')).toBe(false);
    });
  });

  describe('set((bytes32,uint256)[])', () => {
    it('should title the real mainnet batch and give one row per id', () => {
      const { main } = decoder.decode(SET_CALLDATA);

      expect(main.signature).toBe('set((bytes32,uint256)[])');
      expect(main.title).toBe('The sender sets 9 Sky rates through SPBEAM.');
      expect(main.rows).toEqual([
        { label: 'ETH-A', value: '9.5% (950 bps)' },
        { label: 'ETH-B', value: '10% (1,000 bps)' },
        { label: 'ETH-C', value: '9.25% (925 bps)' },
        { label: 'SSR', value: '3.52% (352 bps)' },
        { label: 'WBTC-A', value: '14.5% (1,450 bps)' },
        { label: 'WBTC-B', value: '15% (1,500 bps)' },
        { label: 'WBTC-C', value: '14.25% (1,425 bps)' },
        { label: 'WSTETH-A', value: '10.5% (1,050 bps)' },
        { label: 'WSTETH-B', value: '10.25% (1,025 bps)' },
      ]);
      expect(main.warnings).toBeUndefined();
      expect(main.riskLevel).toBe('low');
    });

    it('should keep each full bytes32 id in the parameters', () => {
      const { main } = decoder.decode(SET_CALLDATA);
      expect(main.parameters[0]!.name).toBe('updates[0] (ETH-A)');
      expect(String(main.parameters[0]!.value)).toBe(
        '(0x4554482d41000000000000000000000000000000000000000000000000000000, 950)'
      );
    });

    it('should name the Safe when the Safe sends the call', () => {
      decoderRegistry.register(new SPBEAMDecoder());
      const decoded = decodeBuiltIn(SPBEAM_ADDRESS, SET_CALLDATA, 'ethereum', { executor: SAFE, safe: SAFE })!;
      expect(decoded.main.title).toBe('The Safe sets 9 Sky rates through SPBEAM.');
    });

    it('should show a repeated id as two rows, without a warning', () => {
      const { main } = decoder.decode(set([['ETH-A', 625n], ['SSR', 450n], ['SSR', 475n]]));
      expect(main.rows?.filter(r => r.label === 'SSR').map(r => r.value)).toEqual(['4.5% (450 bps)', '4.75% (475 bps)']);
      expect(main.warnings).toBeUndefined();
      expect(main.riskLevel).toBe('low');
    });

    it('should state an empty batch in the title, without a warning', () => {
      const { main } = decoder.decode(set([]));
      expect(main.title).toBe('The sender sets 0 Sky rates through SPBEAM.');
      expect(main.warnings).toBeUndefined();
    });

    it('should show the full bytes32 of an id that is not ASCII in its row', () => {
      const id = `0x${'ff'.repeat(32)}` as Hex;
      const { main } = decoder.decode(encode('set', [[{ id, bps: 100n }]]));
      expect(main.rows).toEqual([
        { label: 'Rate 1 id (bytes32)', value: id },
        { label: 'Rate 1', value: '1% (100 bps)' },
      ]);
    });
  });

  describe('file', () => {
    it('should state a per-id bound in plain words, in bps', () => {
      const { main } = decoder.decode(encode('file', [b32('SSR'), b32('step'), 50n]));
      expect(main.title).toBe('The sender sets the maximum step for SSR in SPBEAM to 50 bps.');
      expect(main.rows).toEqual([]);
      expect(main.warnings).toBeUndefined();
      expect(main.riskLevel).toBe('low');
      // The raw bytes32 values stay in the parameters, which the details show.
      expect(main.parameters[0]!.value).toBe(b32('SSR'));
    });

    it('should map min and max to minimum and maximum', () => {
      expect(decoder.decode(encode('file', [b32('ETH-A'), b32('min'), 100n])).main.title).toBe(
        'The sender sets the minimum for ETH-A in SPBEAM to 100 bps.'
      );
      expect(decoder.decode(encode('file', [b32('ETH-A'), b32('max'), 2000n])).main.title).toBe(
        'The sender sets the maximum for ETH-A in SPBEAM to 2,000 bps.'
      );
    });

    it('should state tau in seconds', () => {
      const { main } = decoder.decode(encode('file', [b32('tau'), 3600n]));
      expect(main.title).toBe('The sender sets the minimum time between SPBEAM set calls to 3,600 seconds.');
    });

    it('should state bad as halt and resume', () => {
      expect(decoder.decode(encode('file', [b32('bad'), 1n])).main.title).toBe('The sender halts SPBEAM.');
      expect(decoder.decode(encode('file', [b32('bad'), 0n])).main.title).toBe('The sender resumes SPBEAM.');
    });

    it('should state toc with its date', () => {
      const { main } = decoder.decode(encode('file', [b32('toc'), 1_700_000_000n]));
      expect(main.title).toBe('The sender sets the time of the last set call on SPBEAM.');
      expect(row(main, 'Value')).toBe('1700000000 (2023-11-14T22:13:20.000Z)');
    });

    it('should state an unknown parameter as a fact, with the raw value and no warning', () => {
      const { main } = decoder.decode(encode('file', [b32('maxLine'), 5n]));
      expect(main.title).toBe('The sender sets the parameter maxLine in SPBEAM.');
      expect(main.rows).toEqual([
        { label: 'Value', value: '5' },
        { label: 'Parameter', value: 'maxLine is not a known SPBEAM parameter.' },
      ]);
      expect(main.warnings).toBeUndefined();
    });

    it('should state an unknown per-id parameter as a fact', () => {
      const { main } = decoder.decode(encode('file', [b32('SSR'), b32('hop'), 5n]));
      expect(main.title).toBe('The sender sets the parameter hop for SSR in SPBEAM.');
      expect(row(main, 'Parameter')).toBe('hop is not a known SPBEAM parameter.');
    });

    it('should state a halt flag other than 0 or 1 as a fact', () => {
      const { main } = decoder.decode(encode('file', [b32('bad'), 2n]));
      expect(main.title).toBe('The sender sets the parameter bad in SPBEAM.');
      expect(main.rows).toEqual([{ label: 'Value', value: '2. A halt flag is 0 or 1.' }]);
    });

    it('should never predict what the contract does', () => {
      const calls = [
        set([['SSR', 1n], ['SSR', 2n]]),
        set([]),
        encode('file', [b32('maxLine'), 5n]),
        encode('file', [b32('bad'), 2n]),
        encode('file', [b32('SSR'), b32('hop'), 5n]),
        encode('file', [b32('SSR'), b32('step'), 5n]),
      ];
      for (const data of calls) {
        const { main } = decoder.decode(data);
        const text = [main.title, ...(main.warnings ?? []), ...(main.rows ?? []).map(r => r.value)].join(' ');
        expect(text).not.toMatch(/revert|fails|accepts only|\bmust\b|\bwill\b/i);
      }
    });
  });

  describe('rely, deny, kiss and diss', () => {
    it('should state each change as a fact, with the address in a row and no warning', () => {
      const cases: Array<[string, string]> = [
        ['rely', 'The sender grants admin rights over SPBEAM to the address in the Address row.'],
        ['deny', 'The sender removes admin rights over SPBEAM from the address in the Address row.'],
        ['kiss', 'The sender allows the address in the Address row to call set on SPBEAM.'],
        ['diss', 'The sender stops the address in the Address row from calling set on SPBEAM.'],
      ];
      for (const [name, title] of cases) {
        const { main } = decoder.decode(encode(name, [USR]));
        expect(main.name).toBe(name);
        expect(main.title).toBe(title);
        expect(main.rows).toEqual([{ label: 'Address', value: USR }]);
        expect(main.warnings).toBeUndefined();
        expect(main.riskLevel).toBe('low');
      }
    });
  });

  describe('re-encode self-check', () => {
    // viem's decoder ignores bytes past the end of the encoded arguments, so
    // without this check appended calldata would render as an ordinary call.
    it('should flag trailing calldata, with the bytes in full in a row', () => {
      const result = decoder.decode((SET_CALLDATA + 'cafebabedeadbeef') as Hex);

      expect(result.main.warnings).toEqual([
        '⚠️ The calldata has 8 bytes after the decoded parameters. The signed hash includes them. Confirm the contract expects them.',
      ]);
      expect(row(result.main, 'Extra calldata')).toBe('0xcafebabedeadbeef');
      expect(result.generalWarnings).toBeUndefined();
      expect(result.main.riskLevel).toBe('medium');
      expect(result.main.title).toBe('The sender sets 9 Sky rates through SPBEAM.');
    });

    it('should mark the trailing bytes, so the CLI withholds its all-clear', () => {
      const data = (SET_CALLDATA + 'deadbeef') as Hex;
      const result = decoder.decode(data);

      expect(result.main.trailingCalldata).toBe('0xdeadbeef');
      expect(isCallFullyDecoded({ data, custom: result, decoded: false })).toBe(false);
      expect(decoder.decode(SET_CALLDATA).main.trailingCalldata).toBeUndefined();
    });

    it('should hard-fail a genuine parameter mismatch by the structured flag', () => {
      // A non-canonical encoding: the array's head offset is moved from 0x20 to
      // 0x40 and a padding word inserted. viem follows the offset and decodes
      // the same nine updates, but re-encoding produces the canonical layout,
      // so the bytes do not round-trip.
      const OFFSET_0X40 = '0000000000000000000000000000000000000000000000000000000000000040';
      const PADDING_WORD = '0'.repeat(64);
      const nonCanonical = ('0x474d857f' + OFFSET_0X40 + PADDING_WORD + SET_CALLDATA.slice(74)) as Hex;

      const result = decoder.decode(nonCanonical);

      expect(result.main.reencodeFailure).toBe('mismatch');
      expect(result.main.riskLevel).toBe('high');
      expect(result.generalWarnings).toHaveLength(1);
      expect(row(result.main, 'Raw calldata')).toBe(nonCanonical);
      expect(row(result.main, 'Standard encoding')).toBe(SET_CALLDATA);
      // The bytes are in rows, never in the sentence.
      expect(result.main.warnings!.join(' ')).not.toMatch(/0x[0-9a-f]/i);
    });
  });

  describe('a failed re-encode check withholds the decoding', () => {
    // rely with a non-zero byte above the 20-byte address. viem reads the low
    // 20 bytes, so the decoded call re-encodes to different bytes.
    const clean = encode('rely', [USR]);
    const dirty = (clean.slice(0, 10) + '01' + clean.slice(12)) as Hex;

    it('shows a neutral title, the warning and the bytes, and not the decoded title, rows or parameters', () => {
      const result = decoder.decode(dirty);

      expect(result.main.title).toBe('Not decoded. The calldata is malformed.');
      expect(result.main.warnings).toEqual([
        '⚠️ The calldata is malformed. This can be a sign of tampering. Do not sign this transaction.',
      ]);
      expect(result.main.rows).toEqual([
        { label: 'Function', value: 'rely(address)' },
        { label: 'Standard encoding', value: clean },
        { label: 'Raw calldata', value: dirty },
      ]);
      expect(result.main.parameters).toEqual([]);
      expect(result.main.explanation).not.toContain('admin rights');
      expect(result.main.riskLevel).toBe('high');
      expect(result.generalWarnings).toEqual(result.main.warnings);
    });

    it('counts as high in the call tree, with the general warning once', () => {
      decoderRegistry.register(new SPBEAMDecoder());
      const decoded = decodeBuiltIn(SPBEAM_ADDRESS, dirty, 'ethereum', { executor: SAFE, safe: SAFE })!;

      expect(decoded.main.title).toBe('Not decoded. The calldata is malformed.');
      expect(decoded.main.riskLevel).toBe('high');
      expect(decoded.main.rows!.map(r => r.label)).toEqual(['Function', 'Standard encoding', 'Raw calldata']);
      expect(decoded.generalWarnings).toHaveLength(1);
      expect(decoded.main.warnings).toHaveLength(1);
    });

    it('keeps the decoding when the call only has trailing bytes', () => {
      const result = decoder.decode(`${clean}ab` as Hex);
      expect(result.main.title).toBe('The sender grants admin rights over SPBEAM to the address in the Address row.');
      expect(result.main.parameters).toHaveLength(1);
      expect(result.main.rows).toContainEqual({ label: 'Extra calldata', value: '0xab' });
    });
  });

  describe('unknown selectors', () => {
    it('should throw so the registry falls back to the undecodable state', () => {
      expect(() => decoder.decode('0xdeadbeef00000000000000000000000000000000')).toThrow();
    });
  });
});
