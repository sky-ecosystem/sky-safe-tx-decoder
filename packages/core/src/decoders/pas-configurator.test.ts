/**
 * Tests for the PAS Configurator decoder.
 *
 * The two `setRateLimit` fixtures carry the **live on-chain values** read from
 * the Grove RateLimits contract 0xE016Ae733A77Ba77E7907aAA749394Fc5e75C0e1 on
 * 2026-08-17 — the only two rate-limit keys set on it at that time. They are
 * the exact configuration a Grove cBEAM signer would be re-setting, which makes
 * them the right shape to test the decimal handling against: one key is
 * denominated in USDS (18 decimals) and the other in USDC (6), and both sit at
 * 5,000,000 tokens with a refill of 5,000,000 per day.
 */

import { describe, it, expect } from 'vitest';
import type { Hex } from 'viem';
import { PASConfiguratorDecoder, PAS_BEAM_STATE } from './pas-configurator.js';
import { isCallFullyDecoded } from '../utils/forwarded-calls.js';
import { REENCODE_MISMATCH_WARNING } from './sky-common.js';
import { decodeBuiltIn } from './call-tree.js';
import { decoderRegistry } from './registry.js';
import type { DecodedFunction } from './types.js';
import { encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, parseAbiParameters } from 'viem';
import { isPauFrozenTableCaveat } from './pau-common.js';
import { hasOwnFinding, treeFindings } from './tree-common.js';
import { pauEmbeddedKey, pauKeyedVerificationTargets } from './pau-verify.js';

const CONFIGURATOR = '0xb7E61Df6CAb0A51E9A5dab1A7DD3f942dDe5b929';
const GROVE_RATE_LIMITS = '0xE016Ae733A77Ba77E7907aAA749394Fc5e75C0e1';

/** setRateLimit(GroveRateLimits, LIMIT_USDS_MINT, 5_000_000e18, 5_000_000e18/day) */
const SET_USDS_MINT: Hex =
  '0x91cc936a' +
  '000000000000000000000000e016ae733a77ba77e7907aaa749394fc5e75c0e1' +
  'cb0537d5e5dba65a8edbac12555995860e5b8e1b70996011edb1ca8173e56d3c' +
  '0000000000000000000000000000000000000000000422ca8b0a00a425000000' +
  '000000000000000000000000000000000000000000000003231cdb3dd2377b42';

/** setRateLimit(GroveRateLimits, LIMIT_USDS_TO_USDC, 5_000_000e6, 5_000_000e6/day) */
const SET_USDS_TO_USDC: Hex =
  '0x91cc936a' +
  '000000000000000000000000e016ae733a77ba77e7907aaa749394fc5e75c0e1' +
  '00d4cb8ac2838f11d95b0136a919a13b994f920024aba35eee16dc433c65851c' +
  '0000000000000000000000000000000000000000000000000000048c27395000' +
  '0000000000000000000000000000000000000000000000000000000003730822';

/** setRateLimit(..., LIMIT_USDS_MINT, type(uint256).max, 0) — the unlimited re-pin */
const SET_UNLIMITED: Hex =
  '0x91cc936a' +
  '000000000000000000000000e016ae733a77ba77e7907aaa749394fc5e75c0e1' +
  'cb0537d5e5dba65a8edbac12555995860e5b8e1b70996011edb1ca8173e56d3c' +
  'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' +
  '0000000000000000000000000000000000000000000000000000000000000000';

/** setRateLimit(..., LIMIT_USDS_MINT, type(uint256).max, 1) — reverts on a locked key */
const SET_UNLIMITED_BAD_SLOPE: Hex =
  '0x91cc936a' +
  '000000000000000000000000e016ae733a77ba77e7907aaa749394fc5e75c0e1' +
  'cb0537d5e5dba65a8edbac12555995860e5b8e1b70996011edb1ca8173e56d3c' +
  'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' +
  '0000000000000000000000000000000000000000000000000000000000000001';

/** setRateLimit(..., 0x1111…1111, 1000, 1) — a key no preimage resolves */
const SET_UNRESOLVABLE_KEY: Hex =
  '0x91cc936a' +
  '000000000000000000000000e016ae733a77ba77e7907aaa749394fc5e75c0e1' +
  '1111111111111111111111111111111111111111111111111111111111111111' +
  '00000000000000000000000000000000000000000000000000000000000003e8' +
  '0000000000000000000000000000000000000000000000000000000000000001';

/** setRateLimit(..., LIMIT_USDS_MINT, 0, 0) — closes the limit */
const SET_CLOSED: Hex =
  '0x91cc936a' +
  '000000000000000000000000e016ae733a77ba77e7907aaa749394fc5e75c0e1' +
  'cb0537d5e5dba65a8edbac12555995860e5b8e1b70996011edb1ca8173e56d3c' +
  '0000000000000000000000000000000000000000000000000000000000000000' +
  '0000000000000000000000000000000000000000000000000000000000000000';

/** setRateLimit(..., LIMIT_USDS_MINT, 1000e18, 0) — a limit that never refills */
const SET_NO_REFILL: Hex =
  '0x91cc936a' +
  '000000000000000000000000e016ae733a77ba77e7907aaa749394fc5e75c0e1' +
  'cb0537d5e5dba65a8edbac12555995860e5b8e1b70996011edb1ca8173e56d3c' +
  '00000000000000000000000000000000000000000000003635c9adc5dea00000' +
  '0000000000000000000000000000000000000000000000000000000000000000';

/** callControllerAction(ALM_CONTROLLER, 0xdeadbeef…00ff) */
const CALL_CONTROLLER_ACTION: Hex =
  '0x7051c19c' +
  '0000000000000000000000005c46fc65855c0c7465a1ea85eea0b24b601502d3' +
  '0000000000000000000000000000000000000000000000000000000000000040' +
  '0000000000000000000000000000000000000000000000000000000000000024' +
  'deadbeef00000000000000000000000000000000000000000000000000000000' +
  '000000ff00000000000000000000000000000000000000000000000000000000';

/** keccak256 of the inner calldata above — the BeamState authorisation key */
const INNER_ACTION_HASH =
  '0x3521f38af08caab3904476fa6de273e2c3f6fb19d6cba66246ece19db035fc49';

const SAFE = '0xfeEDfaCeFeEdFaceFEedFACefEEDFaCEfEeDfAce';

/** The value of a row by label. */
function row(main: DecodedFunction, label: string): string | undefined {
  return main.rows?.find(r => r.label === label)?.value;
}

/** The value of a detail row by label. */
function detail(main: DecodedFunction, label: string): string | undefined {
  return main.detailRows?.find(r => r.label === label)?.value;
}

/** setRateLimit with explicit arguments, encoded by hand like the fixtures above. */
function setRateLimit(key: string, maxAmount: bigint, slope: bigint): Hex {
  const word = (n: bigint) => n.toString(16).padStart(64, '0');
  return ('0x91cc936a' +
    '000000000000000000000000e016ae733a77ba77e7907aaa749394fc5e75c0e1' +
    key.replace(/^0x/, '') +
    word(maxAmount) +
    word(slope)) as Hex;
}

const LIMIT_USDS_MINT = '0xcb0537d5e5dba65a8edbac12555995860e5b8e1b70996011edb1ca8173e56d3c';

describe('PASConfiguratorDecoder', () => {
  const decoder = new PASConfiguratorDecoder();

  describe('canDecode', () => {
    it('should accept its own contract address', () => {
      expect(decoder.canDecode(CONFIGURATOR, SET_USDS_MINT)).toBe(true);
    });

    it('should accept a checksum-insensitive address match', () => {
      expect(decoder.canDecode(CONFIGURATOR.toLowerCase() as Hex, SET_USDS_MINT)).toBe(true);
    });

    it('should reject any other contract address', () => {
      expect(decoder.canDecode('0x36B072ed8AFE665E3Aa6DaBa79Decbec63752b22', SET_USDS_MINT)).toBe(false);
    });

    it('should reject data with no selector', () => {
      expect(decoder.canDecode(CONFIGURATOR, '0x')).toBe(false);
    });
  });

  describe('setRateLimit', () => {
    it('should state the key, the amount and the refill per day in the title', () => {
      const { main } = decoder.decode(SET_USDS_MINT);

      expect(main.signature).toBe('setRateLimit(address,bytes32,uint256,uint256)');
      expect(main.title).toBe(
        'The sender sets the PAS rate limit LIMIT_USDS_MINT to 5,000,000 USDS, refilling about 5,000,000 USDS per day.'
      );
      expect(main.riskLevel).toBe('low');
      expect(main.warnings).toBeUndefined();
    });

    it('should name the Safe when the Safe sends the call', () => {
      decoderRegistry.register(new PASConfiguratorDecoder());
      const decoded = decodeBuiltIn(CONFIGURATOR, SET_USDS_MINT, 'ethereum', { executor: SAFE, safe: SAFE })!;
      expect(decoded.main.title).toBe(
        'The Safe sets the PAS rate limit LIMIT_USDS_MINT to 5,000,000 USDS, refilling about 5,000,000 USDS per day.'
      );
    });

    it('should give the rows a signer acts on, in order', () => {
      const { main } = decoder.decode(SET_USDS_MINT);
      expect(main.rows).toEqual([
        { label: 'Governs', value: 'Mint USDS from the allocation vault into the ALM proxy.' },
        { label: 'RateLimits contract', value: GROVE_RATE_LIMITS },
      ]);
    });

    it('should put the bytes32 key, the raw values and the BeamState reads in the details', () => {
      const { main } = decoder.decode(SET_USDS_MINT);
      expect(main.parameters.map(p => [p.name, p.value])).toEqual([
        ['rateLimits', GROVE_RATE_LIMITS],
        ['key', LIMIT_USDS_MINT],
        ['maxAmount', 5_000_000n * 10n ** 18n],
        ['slope', 57_870_370_370_370_370_370n],
      ]);
      expect(detail(main, 'Slope')).toBe('57870370370370370370 per second (57.87037037037037037 USDS per second)');
      expect(detail(main, 'Ceiling and cooldown')).toBe(
        'Read getMaxChange, getHop and getInitRateLimits on the PAS BeamState.'
      );
      expect(detail(main, 'PAS BeamState')).toBe(PAS_BEAM_STATE);
    });

    it('should scale a 6-decimal key to whole USDC, not treat it as 18', () => {
      const { main } = decoder.decode(SET_USDS_TO_USDC);
      expect(main.title).toBe(
        'The sender sets the PAS rate limit LIMIT_USDS_TO_USDC to 5,000,000 USDC, refilling about 5,000,000 USDC per day.'
      );
      expect(row(main, 'Unit')).toBe('Denominated in USDC. The facet multiplies by to18ConversionFactor() to reach USDS.');
    });

    it('should give each scoped address its own row', () => {
      // LIMIT_BASIN_WITHDRAW keyed by USDC and the JTRSY Basin.
      const { main } = decoder.decode(
        setRateLimit('0xdfd7309f2f1b84a83ada77042d91e79a9cb3daf3ecd4c5335dede65b95c888f5', 5n, 0n)
      );
      expect(row(main, 'Scoped to (1 of 2)')).toBe('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
      expect(row(main, 'Scoped to (2 of 2)')).toBe('0xf08943f817e1F902dEbC884c7B19Ea5764594Ac9');
    });

    it('should state that a zero slope does not refill over time, without a warning', () => {
      const { main } = decoder.decode(SET_NO_REFILL);
      expect(main.title).toBe('The sender sets the PAS rate limit LIMIT_USDS_MINT to 1,000 USDS. The limit does not refill over time.');
      expect(main.warnings).toBeUndefined();
    });

    it('should never put a hex value in the title', () => {
      for (const data of [SET_USDS_MINT, SET_UNRESOLVABLE_KEY, SET_UNLIMITED, CALL_CONTROLLER_ACTION]) {
        expect(decoder.decode(data).main.title).not.toMatch(/0x[0-9a-fA-F]/);
      }
    });
  });

  describe('setRateLimit, unknown key', () => {
    it('should put the key in the Key row, warn once, and keep the amounts raw', () => {
      const { main } = decoder.decode(SET_UNRESOLVABLE_KEY);

      expect(main.title).toBe(
        'The sender sets the PAS rate limit in the Key row to 1000 raw units, refilling 86400 raw units per day.'
      );
      expect(row(main, 'Key')).toBe('0x1111111111111111111111111111111111111111111111111111111111111111');
      expect(row(main, 'Unit')).toBe('Raw integers. The calldata does not fix the decimals of this key.');
      expect(main.warnings).toEqual([
        '⚠️ The key in the Key row does not match a known rate limit. Match it against the rate-limit key registry before signing.',
      ]);
      expect(main.riskLevel).toBe('high');
      expect(main.parameters.find(p => p.name === 'maxAmount')!.value).toBe(1000n);
    });
  });

  describe('setRateLimit, the maximum amount', () => {
    it('should show unlimited and keep the raw value in the parameters', () => {
      const { main } = decoder.decode(SET_UNLIMITED);
      expect(main.title).toBe('The sender sets the PAS rate limit LIMIT_USDS_MINT to unlimited.');
      expect(detail(main, 'Maximum amount')).toBe('type(uint256).max');
      expect(main.parameters.find(p => p.name === 'maxAmount')!.value).toBe((1n << 256n) - 1n);
    });

    it('should not warn or add an Effect row on a re-pin with slope 0', () => {
      const { main } = decoder.decode(SET_UNLIMITED);
      expect(main.warnings).toBeUndefined();
      expect(row(main, 'Effect')).toBeUndefined();
      expect(row(main, 'Current limit')).toBeUndefined();
      expect(main.riskLevel).toBe('low');
    });

    it('should state the maximum with a non-zero slope in the title, without a warning', () => {
      const { main } = decoder.decode(SET_UNLIMITED_BAD_SLOPE);
      expect(main.title).toBe(
        'The sender sets the PAS rate limit LIMIT_USDS_MINT to unlimited, refilling less than 0.000001 USDS per day.'
      );
      expect(main.warnings).toBeUndefined();
      expect(main.riskLevel).toBe('low');
    });
  });

  describe('setRateLimit, maximum amount 0', () => {
    it('should not warn, and state the zero limit in the title only', () => {
      const { main } = decoder.decode(SET_CLOSED);
      expect(main.title).toBe('The sender sets the PAS rate limit LIMIT_USDS_MINT to 0 USDS. The limit does not refill over time.');
      expect(main.warnings).toBeUndefined();
      expect(row(main, 'Effect')).toBeUndefined();
    });
  });

  describe('callControllerAction', () => {
    const GROVE_CONTROLLER = '0xbf83F5974B932c7D842254042717D6A2706CE5eE';
    const POOL = '0xbAFeAd7c60Ea473758ED6c6021505E8BBd7e8E5d';
    const ACTION_ABI = parseAbi(['function callControllerAction(address controller, bytes data)']);
    /** Grove UniswapV3Facet.setMaxSlippage, call selector 0x140aad6a, delegate selector 0x73d76dbe. */
    const setMaxSlippage = (pool: string, value: bigint): Hex =>
      `0x140aad6a${encodeAbiParameters(parseAbiParameters('address, uint256'), [pool as Hex, value]).slice(2)}` as Hex;
    const action = (controller: string, inner: Hex): Hex =>
      encodeFunctionData({ abi: ACTION_ABI, functionName: 'callControllerAction', args: [controller as Hex, inner] });

    it('should decode the inner call of a PAU Controller as a child, without a parent warning', () => {
      const inner = setMaxSlippage(POOL, 995_000_000_000_000_000n);
      const data = action(GROVE_CONTROLLER, inner);
      const result = decoder.decode(data);

      expect(result.main.title).toBe('The sender runs a staged action on the Grove PAU Controller.');
      expect(result.main.warnings).toBeUndefined();
      expect(result.main.rows).toEqual([
        { label: 'Controller', value: GROVE_CONTROLLER },
        { label: 'Inner calldata', value: inner },
      ]);
      expect(detail(result.main, 'Action hash')).toBe(keccak256(inner));
      expect(detail(result.main, 'Authorization')).toBe(
        'Read isControllerActionEnabled(action hash, controller) on the PAS BeamState.'
      );

      expect(result.nested).toHaveLength(1);
      const child = result.nested![0]!;
      expect(child.location).toBe('Inner call');
      expect(child.target).toBe(GROVE_CONTROLLER);
      expect(child.rawCalldata).toBe(inner);
      expect(child.signature).toBe('setMaxSlippage(address,uint256)');
      expect(child.title).toMatch(/^The PAU Controller sets the max slippage of Uniswap v3 AUSD\/USDC to /);
      expect(child.rows).toContainEqual({ label: 'Pool', value: POOL });
      // The frozen-table note is a neutral note on the decoded child.
      expect(child.warnings!.filter(isPauFrozenTableCaveat)).toHaveLength(1);
      expect(hasOwnFinding(child)).toBe(false);
      expect(result.generalWarnings).toBeUndefined();

      // The live check reads the inner selector on the Grove Controller, under
      // the key of the child.
      expect(pauKeyedVerificationTargets('top', CONFIGURATOR, data)).toEqual([
        { key: pauEmbeddedKey('top', 0), target: { controller: GROVE_CONTROLLER, callSelectors: ['0x140aad6a'] } },
      ]);
      // Only a call to the Configurator carries a controller action.
      expect(pauKeyedVerificationTargets('top', GROVE_RATE_LIMITS, data)).toEqual([]);
    });

    it('should name the Safe and place the child in the call tree', () => {
      decoderRegistry.register(new PASConfiguratorDecoder());
      const data = action(GROVE_CONTROLLER, setMaxSlippage(POOL, 995_000_000_000_000_000n));
      const decoded = decodeBuiltIn(CONFIGURATOR, data, 'ethereum', { executor: SAFE, safe: SAFE })!;
      expect(decoded.main.title).toBe('The Safe runs a staged action on the Grove PAU Controller.');
      expect(decoded.nested![0]!.location).toBe('Inner call');
    });

    it('should keep the inner call of an unknown controller undecoded, with one warning', () => {
      const { main, nested } = decoder.decode(CALL_CONTROLLER_ACTION);

      expect(main.title).toBe('The sender runs a staged action on the controller in the Controller row.');
      expect(main.rows).toEqual([
        { label: 'Controller', value: '0x5c46Fc65855c0C7465a1EA85EEA0B24B601502D3' },
        {
          label: 'Inner calldata',
          value: '0xdeadbeef00000000000000000000000000000000000000000000000000000000000000ff',
        },
      ]);
      expect(detail(main, 'Action hash')).toBe(INNER_ACTION_HASH);
      expect(detail(main, 'Inner selector')).toBe('0xdeadbeef');
      expect(main.warnings).toEqual(['⚠️ Before signing, decode the inner calldata in the Inner calldata row.']);
      expect(main.riskLevel).toBe('medium');
      expect(nested).toBeUndefined();
      expect(pauKeyedVerificationTargets('top', CONFIGURATOR, CALL_CONTROLLER_ACTION)).toEqual([]);
    });

    it('should add a plain warning for inner calldata without a selector, for an unknown controller', () => {
      const data = ('0x7051c19c' +
        '0000000000000000000000005c46fc65855c0c7465a1ea85eea0b24b601502d3' +
        '0000000000000000000000000000000000000000000000000000000000000040' +
        '0000000000000000000000000000000000000000000000000000000000000002' +
        '1234000000000000000000000000000000000000000000000000000000000000') as Hex;
      const { main } = decoder.decode(data);
      expect(main.warnings).toContain(
        '⚠️ The inner calldata does not have a 4-byte selector. Confirm it is the staged action.'
      );
      expect(detail(main, 'Inner selector')).toBe('None');
    });

    it('should show a Not decoded child for a selector the frozen table does not hold', () => {
      const inner = '0xdeadbeef0000000000000000000000000000000000000000000000000000000000000001' as Hex;
      const result = decoder.decode(action(GROVE_CONTROLLER, inner));
      const child = result.nested![0]!;

      expect(child.name).toBe('not decoded');
      expect(child.title).toBe('Not decoded. The call selector is not in the frozen dispatch table.');
      expect(child.riskLevel).toBe('high');
      expect(result.main.warnings).toBeUndefined();
      expect(result.main.riskLevel).toBe('high');
      expect(treeFindings(result).high).toEqual([child]);
    });

    it('should count a malformed inner call once, on the inner call, inside an embedded Safe transaction', () => {
      decoderRegistry.register(new PASConfiguratorDecoder());
      const clean = setMaxSlippage(POOL, 995_000_000_000_000_000n);
      const dirty = `${clean.slice(0, 10)}ff${clean.slice(12)}` as Hex;
      const EXEC = parseAbi([
        'function execTransaction(address to, uint256 value, bytes data, uint8 operation, uint256 safeTxGas, uint256 baseGas, uint256 gasPrice, address gasToken, address refundReceiver, bytes signatures)',
      ]);
      const ZERO = '0x0000000000000000000000000000000000000000';
      const exec = encodeFunctionData({
        abi: EXEC,
        functionName: 'execTransaction',
        args: [CONFIGURATOR, 0n, action(GROVE_CONTROLLER, dirty), 0, 0n, 0n, 0n, ZERO, ZERO, '0x'],
      });
      const OTHER_SAFE = '0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe';
      const decoded = decodeBuiltIn(OTHER_SAFE, exec, 'ethereum', { executor: SAFE, safe: SAFE })!;

      const findings = treeFindings(decoded);
      expect(findings.high).toHaveLength(1);
      expect(findings.high[0]!.reencodeFailure).toBe('mismatch');
      expect(findings.high[0]!.location).toBe('Inner call');
      // The well-formed controller action does not carry the inner call's warning.
      const pas = decoded.nested![0]!;
      expect(pas.name).toBe('callControllerAction');
      expect(pas.warnings ?? []).not.toContain(REENCODE_MISMATCH_WARNING);
      expect(decoded.generalWarnings).toEqual([REENCODE_MISMATCH_WARNING]);
    });

    it('should withhold an inner call that does not re-encode, at high risk', () => {
      // A non-zero byte above the pool address in the inner call.
      const clean = setMaxSlippage(POOL, 995_000_000_000_000_000n);
      const dirty = `${clean.slice(0, 10)}01${clean.slice(12)}` as Hex;
      const result = decoder.decode(action(GROVE_CONTROLLER, dirty));
      const child = result.nested![0]!;

      expect(child.reencodeFailure).toBe('mismatch');
      expect(child.title).toBe('Not decoded. The calldata is malformed.');
      expect(child.parameters).toEqual([]);
      expect(child.rows!.map(r => r.label)).toEqual(['Function', 'Standard encoding', 'Forwarded calldata', ]);
      expect(child.warnings).toEqual([REENCODE_MISMATCH_WARNING]);
      expect(result.main.riskLevel).toBe('high');
      expect(result.generalWarnings).toEqual([REENCODE_MISMATCH_WARNING]);
    });
  });

  describe('re-encode self-check', () => {
    // viem's decoder ignores bytes past the end of the encoded arguments, so
    // without this check appended calldata would render as an ordinary call.
    it('should flag trailing calldata as extra bytes, with the bytes in a row', () => {
      const result = decoder.decode((SET_USDS_MINT + 'deadbeef') as Hex);

      expect(result.main.warnings).toEqual([
        '⚠️ The calldata has 4 bytes after the decoded parameters. The signed hash includes them. Confirm the contract expects them.',
      ]);
      expect(row(result.main, 'Extra calldata')).toBe('0xdeadbeef');
      expect(result.generalWarnings).toBeUndefined();
      expect(result.main.riskLevel).toBe('medium');
    });

    it('should mark the trailing bytes, so the CLI withholds its all-clear', () => {
      for (const clean of [SET_USDS_MINT, CALL_CONTROLLER_ACTION]) {
        const data = (clean + 'deadbeef') as Hex;
        const result = decoder.decode(data);

        expect(result.main.trailingCalldata).toBe('0xdeadbeef');
        expect(isCallFullyDecoded({ data, custom: result, decoded: false })).toBe(false);
        expect(decoder.decode(clean).main.trailingCalldata).toBeUndefined();
      }
    });

    it('should hard-fail a non-canonical encoding by the structured flag', () => {
      // A non-zero byte above the 20-byte rateLimits address. viem reads the
      // low 20 bytes, so the decoded call re-encodes to different bytes.
      const dirty = (SET_USDS_MINT.slice(0, 10) + '01' + SET_USDS_MINT.slice(12)) as Hex;
      const result = decoder.decode(dirty);

      expect(result.main.reencodeFailure).toBe('mismatch');
      expect(result.main.riskLevel).toBe('high');
      expect(result.generalWarnings).toHaveLength(1);
      expect(row(result.main, 'Raw calldata')).toBe(dirty);
      expect(row(result.main, 'Standard encoding')).toBe(SET_USDS_MINT);
      expect(result.main.title).not.toMatch(/0x/);
    });

    it('should carry the mismatch through the call tree once, as a general warning', () => {
      decoderRegistry.register(new PASConfiguratorDecoder());
      const dirty = (SET_USDS_MINT.slice(0, 10) + '01' + SET_USDS_MINT.slice(12)) as Hex;
      const decoded = decodeBuiltIn(CONFIGURATOR, dirty, 'ethereum', { executor: SAFE, safe: SAFE })!;

      expect(decoded.main.riskLevel).toBe('high');
      expect(decoded.generalWarnings).toEqual([REENCODE_MISMATCH_WARNING]);
      expect(decoded.main.warnings!.filter(w => w === REENCODE_MISMATCH_WARNING)).toHaveLength(1);
    });
  });

  describe('unknown selectors', () => {
    it('should throw so the registry falls back to the undecodable state', () => {
      expect(() => decoder.decode('0xdeadbeef00000000000000000000000000000000')).toThrow();
    });

    it('should not decode a BeamState function that is not on this contract', () => {
      // stop(), a real PAS function, but on BeamState, not the Configurator
      expect(() => decoder.decode('0x07da68f5')).toThrow();
    });
  });

  describe('getSupportedFunctions', () => {
    it('should list exactly the two state-changing functions the contract has', () => {
      expect(decoder.getSupportedFunctions().sort()).toEqual(['callControllerAction', 'setRateLimit']);
    });
  });
});
