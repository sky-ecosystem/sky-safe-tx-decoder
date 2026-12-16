/**
 * Tests for the PAU AdministeredAgent decoder.
 *
 * The five fixture cases are the real MultiSend payloads of five executed
 * mainnet transactions from Grove's allocator Safe
 * 0x9187807e07112359C481870feB58f0c117a29179, nonces 8 to 12. They are read
 * from the UI's dev fixtures rather than copied here, so the test decodes the
 * exact bytes the dev mock serves: a fixture that stops decoding fails this
 * suite instead of only looking wrong in a browser.
 *
 * They also exercise the full nesting the decoder exists for —
 * MultiSend -> AdministeredAgent.batchCall -> Controller -> facet — which a
 * copied inner payload would not.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Address, Hex } from 'viem';
import { encodeAbiParameters, encodeFunctionData, getAddress, parseAbi } from 'viem';
import { decodeMultiSend } from '../security/multisend-decoder.js';
import { PAUAdministeredAgentDecoder, createPauAgentDecoders } from './pau-agent.js';
import { isPauFrozenTableCaveat } from './pau-common.js';
import { hasOwnFinding, treeFindings } from './tree-common.js';
import { findForwardedCalls, isCallFullyDecoded } from '../utils/forwarded-calls.js';

const GROVE_AGENT = '0xdBD17832df0e57b1732cE1C84c652E820e549BAa';
const GROVE_CONTROLLER = '0xbf83F5974B932c7D842254042717D6A2706CE5eE';
const UNISWAP_V3_FACET = '0x445D9Dc752F269Be48250f1A180CAC4c61cE4bab';
const AUSD_USDC_POOL = '0xbAFeAd7c60Ea473758ED6c6021505E8BBd7e8E5d';

const SECOND_AGENT = '0x1837505D104F7a6D8b7e19452610B0A3D652EF12';
const SECOND_CONTROLLER = '0x24169Afb34fAe4D4356BC54Bd80319131e35ca38';
const PSM_FACET = '0xE4A5dAc768a310cc2316f258901b32E499653064';
const ERC4626_FACET = '0x1dCA18608c89174181153E786778705b4A0E1a06';
/** "Osero x Gauntlet USDC Prime", 18-decimal shares over USDC. Not on Sourcify. */
const OSERO_VAULT = '0x802148D518A6De2aF866f9A61ffB5e5C39156dB2';

/**
 * Real Controller calldata from Safe 0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26.
 *
 * - nonce 22, safeTxHash 0x258d719cff23b4c21250933e471645f28e1c8ed8d10cb3692c16e4c30b8163e9:
 *   swapUSDSToUSDC and deposit
 * - nonce 23, safeTxHash 0xf3f4dac699606e56bfb467feb0f06fe9560e6060dc84d464554d19eb69903dfe:
 *   withdraw
 * - nonce 24, safeTxHash 0xb361e998b3b5c25c2c536f83ad558efdb2d24e1209a50b06d26c0a5e4aba4fda:
 *   redeem
 */
const REAL = {
  swapUSDSToUSDC:
    '0x3f45168c000000000000000000000000000000000000000000000000000000e8d4a51000',
  deposit:
    '0xfc78974a000000000000000000000000802148d518a6de2af866f9a61ffb5e5c39156db2000000000000000000000000000000000000000000000000000000e8d4a5100000000000000000000000000000000000000000000000d2e2eb6c9f64d10bef60',
  withdraw:
    '0xd04771b8000000000000000000000000802148d518a6de2af866f9a61ffb5e5c39156db20000000000000000000000000000000000000000000000000000005d21dba000000000000000000000000000000000000000000000005484860fb7f9de20c037',
  redeem:
    '0xe7accdce000000000000000000000000802148d518a6de2af866f9a61ffb5e5c39156db2000000000000000000000000000000000000000000007ea954dee7dfbfcc32240000000000000000000000000000000000000000000000000000008b92d193c5',
} as const satisfies Record<string, Hex>;

/** The complete Safe transaction data of nonces 22, 23 and 24. */
const REAL_NONCE_22: Hex =
  '0x8d80ff0a0000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000032b001837505d104f7a6d8b7e19452610b0a3d652ef12000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000a41b8b921d00000000000000000000000024169afb34fae4d4356bc54bd80319131e35ca3800000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000024a5b7e02d00000000000000000000000000000000000000000000d3c21bcecceda100000000000000000000000000000000000000000000000000000000000000001837505d104f7a6d8b7e19452610b0a3d652ef12000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000a41b8b921d00000000000000000000000024169afb34fae4d4356bc54bd80319131e35ca38000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000243f45168c000000000000000000000000000000000000000000000000000000e8d4a5100000000000000000000000000000000000000000000000000000000000001837505d104f7a6d8b7e19452610b0a3d652ef12000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000e41b8b921d00000000000000000000000024169afb34fae4d4356bc54bd80319131e35ca3800000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000064fc78974a000000000000000000000000802148d518a6de2af866f9a61ffb5e5c39156db2000000000000000000000000000000000000000000000000000000e8d4a5100000000000000000000000000000000000000000000000d2e2eb6c9f64d10bef6000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000';
const REAL_NONCE_23: Hex =
  '0x1b8b921d00000000000000000000000024169afb34fae4d4356bc54bd80319131e35ca3800000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000064d04771b8000000000000000000000000802148d518a6de2af866f9a61ffb5e5c39156db20000000000000000000000000000000000000000000000000000005d21dba000000000000000000000000000000000000000000000005484860fb7f9de20c03700000000000000000000000000000000000000000000000000000000';
const REAL_NONCE_24: Hex =
  '0x1b8b921d00000000000000000000000024169afb34fae4d4356bc54bd80319131e35ca3800000000000000000000000000000000000000000000000000000000000000400000000000000000000000000000000000000000000000000000000000000064e7accdce000000000000000000000000802148d518a6de2af866f9a61ffb5e5c39156db2000000000000000000000000000000000000000000007ea954dee7dfbfcc32240000000000000000000000000000000000000000000000000000008b92d193c500000000000000000000000000000000000000000000000000000000';

const CALL_ABI = parseAbi(['function call(address target, bytes data)']);

/** ERC4626Facet.setMaxExchangeRate through call selector 0xa3124407. */
function setMaxExchangeRate(token: Address, shares: bigint, maxExpectedAssets: bigint): Hex {
  return ('0xa3124407' +
    encodeAbiParameters(
      [{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }],
      [token, shares, maxExpectedAssets]
    ).slice(2)) as Hex;
}

/**
 * A context bullet, matched on its label and value. The separator between them
 * is the decoder's own and is matched as any single non-space character.
 */
function bullet(label: string, value: string): RegExp {
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`${escape(label)} \\S ${escape(value)}`);
}

const ALL_FIXTURES = [
  'pau-usds-mint-basin-deposit',
  'pau-basin-withdraw-psm-burn',
  'pau-uniswap-v3-swap',
  'pau-uniswap-v3-add-liquidity',
  'pau-uniswap-v3-remove-liquidity',
];

const decoder = new PAUAdministeredAgentDecoder({
  address: GROVE_AGENT,
  label: 'Grove PAU AdministeredAgent',
  network: 'ethereum',
});

const BATCH_CALL_ABI = parseAbi([
  'function batchCall(address[] targets, bytes[] data, uint256[] values)',
]);

/** Build a batchCall payload from raw Controller calldata. */
function batchCall(calls: Array<{ target: Address; data: Hex; value?: bigint }>): Hex {
  return encodeFunctionData({
    abi: BATCH_CALL_ABI,
    functionName: 'batchCall',
    args: [
      calls.map(call => call.target),
      calls.map(call => call.data),
      calls.map(call => call.value ?? 0n),
    ],
  });
}

const FIXTURE_DIR = fileURLToPath(new URL('../../../ui/src/dev/fixtures/', import.meta.url));

/** The AdministeredAgent call inside a fixture's MultiSend payload. */
function agentCallFromFixture(name: string): Hex {
  const fixture = JSON.parse(readFileSync(`${FIXTURE_DIR}${name}.json`, 'utf8'));
  const inner = decodeMultiSend(fixture.transaction.data as Hex);
  if (!inner) throw new Error(`${name}: not a MultiSend payload`);
  const agentCall = inner.find(item => item.to.toLowerCase() === GROVE_AGENT.toLowerCase());
  if (!agentCall) throw new Error(`${name}: no call to ${GROVE_AGENT}`);
  return agentCall.data;
}

describe('the frozen table note on the Grove fixtures', () => {
  it('is not a finding on any fixture', () => {
    for (const name of ALL_FIXTURES) {
      const decoded = decoder.decode(agentCallFromFixture(name));
      expect(decoded.main.warnings!.filter(isPauFrozenTableCaveat), name).toHaveLength(1);
      expect(treeFindings(decoded), name).toEqual({ high: [], medium: [] });
    }
  });
});

describe('PAUAdministeredAgentDecoder.canDecode', () => {
  it('claims a batchCall to its own agent', () => {
    expect(decoder.canDecode(GROVE_AGENT, '0x4e120423' as Hex)).toBe(true);
  });

  it('ignores another address', () => {
    expect(decoder.canDecode('0x1111111111111111111111111111111111111111', '0x4e120423' as Hex)).toBe(
      false
    );
  });

  it('claims call(address,bytes) to its own agent', () => {
    // Safe 0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26 reaches the second
    // Controller through call as well as batchCall.
    expect(decoder.canDecode(GROVE_AGENT, '0x1b8b921d' as Hex)).toBe(true);
  });

  it('ignores call(address,uint256,bytes), which the agent does not declare', () => {
    expect(decoder.canDecode(GROVE_AGENT, '0x6dbf2fa0' as Hex)).toBe(false);
  });

  it('builds one decoder per known AdministeredAgent', () => {
    const decoders = createPauAgentDecoders();
    expect(decoders.length).toBeGreaterThanOrEqual(2);
    expect(decoders.map(d => d.contractAddress)).toContain(GROVE_AGENT);
  });
});

describe('the five real Grove transactions', () => {
  it('decodes nonce 8 — mint USDS, then deposit it into the JTRSY Basin', () => {
    const decoded = decoder.decode(agentCallFromFixture('pau-usds-mint-basin-deposit'));

    expect(decoded.isMulticall).toBe(true);
    expect(decoded.main.name).toBe('batchCall');
    expect(decoded.generalWarnings).toBeUndefined();
    expect(decoded.nested).toHaveLength(2);

    const [mint, deposit] = decoded.nested!;
    expect(mint!.name).toBe('mint');
    expect(mint!.signature).toBe('mint(uint256)');
    expect(mint!.explanation).toContain('0xa5b7e02d');
    expect(mint!.explanation).toContain('0xa0712d68');
    expect(paramValue(mint!, 'usdsAmount')).toContain('111,072.717425 USDS');

    expect(deposit!.name).toBe('deposit');
    expect(deposit!.signature).toBe('deposit(address,address,uint256,uint256)');
    expect(paramValue(deposit!, 'basin')).toBe('0xf08943f817e1F902dEbC884c7B19Ea5764594Ac9');
    expect(paramValue(deposit!, 'asset')).toBe('0xdC035D45d973E3EC169d2276DDab16f1e407384F');
    expect(paramValue(deposit!, 'amount')).toContain('111,072.717425 USDS');
  });

  it('decodes nonce 9 — Basin withdraw, PSM swap, USDS burn', () => {
    const decoded = decoder.decode(agentCallFromFixture('pau-basin-withdraw-psm-burn'));

    expect(decoded.nested).toHaveLength(3);
    expect(decoded.nested!.map(call => call.name)).toEqual(['withdraw', 'swapUSDCToUSDS', 'burn']);
    expect(decoded.nested![0]!.signature).toBe('withdraw(address,address,uint256,uint256)');
    expect(paramValue(decoded.nested![0]!, 'maxAmount')).toContain('10,000,000 USDC');
    expect(paramValue(decoded.nested![1]!, 'usdcAmount')).toContain('111,084.66881 USDC');
    expect(paramValue(decoded.nested![2]!, 'usdsAmount')).toContain('111,084.66881 USDS');
  });

  it('decodes nonce 10 — a Uniswap v3 swap', () => {
    const decoded = decoder.decode(agentCallFromFixture('pau-uniswap-v3-swap'));

    expect(decoded.nested).toHaveLength(1);
    const swap = decoded.nested![0]!;
    expect(swap.signature).toBe('swap(address,address,uint256,uint256,uint24)');
    expect(paramValue(swap, 'pool')).toBe(AUSD_USDC_POOL);
    expect(paramValue(swap, 'tokenIn')).toBe('0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48');
    expect(paramValue(swap, 'amountIn')).toBe('750000000000');
    expect(paramValue(swap, 'tickDelta')).toBe('10');
    // maxSlippage does not bound a swap, and the decoder says so.
    expect(swap.explanation).toContain('not by maxSlippage');
  });

  it('decodes nonce 11 — addLiquidity, with its tick and amount tuples', () => {
    const decoded = decoder.decode(agentCallFromFixture('pau-uniswap-v3-add-liquidity'));

    const add = decoded.nested![0]!;
    expect(add.name).toBe('addLiquidity');
    expect(add.signature).toBe(
      'addLiquidity(address,uint256,(int24,int24),(uint256,uint256),(uint256,uint256),uint256)'
    );
    expect(paramValue(add, 'ticks')).toBe('{lower: -10, upper: 10}');
    expect(paramValue(add, 'target')).toBe('{amount0: 48900000000, amount1: 51100000000}');
    expect(paramValue(add, 'min')).toBe('{amount0: 48875549999, amount1: 48875549999}');
    expect(paramValue(add, 'deadline')).toBe('1787187563');
  });

  it('decodes nonce 12 — removeLiquidity', () => {
    const decoded = decoder.decode(agentCallFromFixture('pau-uniswap-v3-remove-liquidity'));

    const remove = decoded.nested![0]!;
    expect(remove.name).toBe('removeLiquidity');
    expect(remove.signature).toBe('removeLiquidity(address,uint256,uint128,(uint256,uint256),uint256)');
    expect(paramValue(remove, 'tokenId')).toBe('1352494');
    expect(paramValue(remove, 'liquidity')).toBe('1000223324856');
  });

  it('names the Controller, facet, integration and both selectors on every call', () => {
    for (const name of ALL_FIXTURES) {
      const decoded = decoder.decode(agentCallFromFixture(name));
      for (const call of decoded.nested!) {
        expect(call.explanation).toContain(`Controller — ${GROVE_CONTROLLER}`);
        expect(call.explanation).toMatch(/Facet — 0x[0-9a-fA-F]{40} \(\w+\)/);
        expect(call.explanation).toMatch(/Call selector \(sent\) — 0x[0-9a-f]{8}/);
        expect(call.explanation).toMatch(/Delegate selector \(executed\) — 0x[0-9a-f]{8}/);
        expect(call.explanation).toMatch(/Integration id — 0x[0-9a-f]{64}/);
        expect(call.explanation).toContain('ETH value — 0 wei');
      }
    }
  });

  it('carries each call\'s target and complete calldata on the call itself', () => {
    for (const name of ALL_FIXTURES) {
      const agentCall = agentCallFromFixture(name);
      const decoded = decoder.decode(agentCall);
      for (const call of decoded.nested!) {
        expect(call.target).toBe(GROVE_CONTROLLER);
        expect(call.rawCalldata).toMatch(/^0x[0-9a-f]+$/);
        // The complete bytes, not a prefix: the batch calldata contains them.
        expect(agentCall).toContain(call.rawCalldata!.slice(2));
      }
    }
  });

  it('states the frozen block once for the batch, never on a call', () => {
    const decoded = decoder.decode(agentCallFromFixture('pau-basin-withdraw-psm-burn'));

    const caveats = decoded.main.warnings!.filter(isPauFrozenTableCaveat);
    expect(caveats).toHaveLength(1);
    expect(caveats[0]).toMatch(/frozen at block \d+ \(\d{4}-\d{2}-\d{2}\)/);

    // Three calls, one caveat. Repeating it under each buried the arguments,
    // and the web UI drops it in favour of its own live-check banner.
    expect(decoded.nested).toHaveLength(3);
    for (const call of decoded.nested!) {
      expect(call.explanation).not.toContain('frozen at block');
      expect(call.warnings ?? []).not.toContain(expect.stringContaining('frozen at block'));
    }
  });

  it('does not repeat the selector-swap mechanics under every call', () => {
    // The two selector bullets directly above said it already.
    const decoded = decoder.decode(agentCallFromFixture('pau-basin-withdraw-psm-burn'));
    for (const call of decoded.nested!) {
      expect(call.explanation).not.toContain('does not execute');
      expect(call.explanation).not.toContain('delegatecalls');
    }
  });

  it('never elides an identifier', () => {
    for (const name of [
      'pau-usds-mint-basin-deposit',
      'pau-basin-withdraw-psm-burn',
      'pau-uniswap-v3-swap',
    ]) {
      const decoded = decoder.decode(agentCallFromFixture(name));
      const rendered = [
        decoded.main.explanation,
        ...decoded.main.parameters.map(p => String(p.value)),
        ...decoded.nested!.flatMap(call => [
          call.explanation,
          ...call.parameters.map(p => String(p.value)),
        ]),
      ].join('\n');
      expect(rendered).not.toContain('…');
      expect(rendered).not.toContain('...');
    }
  });
});

describe('a Controller this build holds no table for', () => {
  const UNKNOWN_CONTROLLER = '0x0DD65461610Fe5b65cE50A870B10ED0F3d24d8C2';
  const decoded = decoder.decode(
    batchCall([{ target: UNKNOWN_CONTROLLER, data: '0xa5b7e02d000000000000000000000000000000000000000000000000000000000000002a' }])
  );
  const call = decoded.nested![0]!;

  it('refuses to name the call', () => {
    expect(call.name).toBe('unknown Controller');
    expect(call.riskLevel).toBe('high');
  });

  it('tells the signer how to resolve the selector themselves', () => {
    expect(call.explanation).toContain('Read getDispatch(');
    expect(call.explanation).toContain('before signing');
  });

  it('renders the target, the selector and the full calldata', () => {
    expect(call.explanation).toContain(UNKNOWN_CONTROLLER);
    expect(call.explanation).toContain('0xa5b7e02d');
    expect(call.target).toBe(UNKNOWN_CONTROLLER);
    expect(call.rawCalldata).toBe(
      '0xa5b7e02d000000000000000000000000000000000000000000000000000000000000002a'
    );
  });

  it('lifts the warning onto the batch, which is where the UI renders it', () => {
    expect(decoded.main.riskLevel).toBe('high');
    expect(decoded.main.warnings!.join('\n')).toContain(UNKNOWN_CONTROLLER);
  });
});

describe('a call selector the frozen table does not hold', () => {
  const decoded = decoder.decode(
    batchCall([{ target: GROVE_CONTROLLER, data: '0xdeadbeef0000000000000000000000000000000000000000000000000000000000000001' }])
  );
  const call = decoded.nested![0]!;

  it('refuses to name the call', () => {
    expect(call.name).toBe('unknown call selector');
    expect(call.riskLevel).toBe('high');
  });

  it('says the mapping is on-chain state and names the frozen block', () => {
    expect(call.explanation).toContain('Read getDispatch(');
    expect(call.explanation).toMatch(/frozen at block \d+/);
    expect(call.explanation).toContain('0xdeadbeef');
    expect(call.explanation).toContain(GROVE_CONTROLLER);
  });

  it('tells the signer which read settles it', () => {
    expect(call.explanation).toContain('getDispatch(0xdeadbeef)');
  });
});

describe('setMaxSlippage rendering', () => {
  const setMaxSlippage = (value: bigint) =>
    ('0x140aad6a' +
      AUSD_USDC_POOL.slice(2).toLowerCase().padStart(64, '0') +
      value.toString(16).padStart(64, '0')) as Hex;

  it('renders 0.999e18 with the inverted meaning stated', () => {
    const decoded = decoder.decode(
      batchCall([{ target: GROVE_CONTROLLER, data: setMaxSlippage(999000000000000000n) }])
    );
    const call = decoded.nested![0]!;
    expect(call.signature).toBe('setMaxSlippage(address,uint256)');
    expect(paramValue(call, 'maxSlippage')).toContain('999000000000000000');
    expect(paramValue(call, 'maxSlippage')).toContain('at least 99.9% of expected');
    expect(call.explanation).toContain('keyed by pool, not token');
    expect(call.warnings).toEqual([]);
  });

  it('warns that 0 disables the integration rather than forbidding slippage', () => {
    const decoded = decoder.decode(
      batchCall([{ target: GROVE_CONTROLLER, data: setMaxSlippage(0n) }])
    );
    const call = decoded.nested![0]!;
    expect(paramValue(call, 'maxSlippage')).toContain('unset');
    expect(call.warnings!.join('\n')).toContain('does NOT mean zero tolerance');
    // The UI renders the batch's warnings, not a nested call's, so it must land there too.
    expect(decoded.main.warnings!.join('\n')).toContain('does NOT mean zero tolerance');
  });

  it('applies the same reading to the AaveFacet on the second Controller', () => {
    // AaveFacet.setMaxSlippage carries the same delegate selector 0x73d76dbe as
    // the UniswapV3Facet's, at a different call selector, on a different
    // Controller. Its source computes the same minimum-fraction check.
    const data = ('0x0c61b8e5' +
      encodeAbiParameters(
        [{ type: 'address' }, { type: 'uint256' }],
        ['0x1111111111111111111111111111111111111111', 995000000000000000n]
      ).slice(2)) as Hex;
    const decoded = decoder.decode(
      batchCall([{ target: '0x24169Afb34fAe4D4356BC54Bd80319131e35ca38', data }])
    );
    const call = decoded.nested![0]!;
    expect(call.signature).toBe('setMaxSlippage(address,uint256)');
    expect(call.explanation).toContain('(AaveFacet)');
    // A different facet from the UniswapV3Facet entry above, under the same
    // delegate selector 0x73d76dbe.
    expect(call.explanation).not.toContain(UNISWAP_V3_FACET);
    expect(paramValue(call, 'maxSlippage')).toContain('at least 99.5% of expected');
    expect(call.explanation).toContain('keyed by the aToken, not the underlying token');
  });

  it('renders 1e18 as no slippage allowed', () => {
    const decoded = decoder.decode(
      batchCall([{ target: GROVE_CONTROLLER, data: setMaxSlippage(10n ** 18n) }])
    );
    expect(paramValue(decoded.nested![0]!, 'maxSlippage')).toContain('no slippage allowed');
  });
});

describe('tick bounds and TWAP windows', () => {
  it('shows a negative int24 tick bound as its raw value with the type stated', () => {
    const data = ('0x59301309' +
      encodeAbiParameters(
        [{ type: 'address' }, { type: 'int24' }],
        [AUSD_USDC_POOL, -276330]
      ).slice(2)) as Hex;
    const decoded = decoder.decode(batchCall([{ target: GROVE_CONTROLLER, data }]));
    const call = decoded.nested![0]!;
    expect(call.signature).toBe('setLiquidityLowerTickBound(address,int24)');
    expect(paramValue(call, 'lowerTickBound')).toBe('-276330');
    expect(call.parameters.find(p => p.name === 'lowerTickBound')!.type).toBe('int24');
    expect(call.explanation).toContain('a Uniswap v3 tick, not a price');
  });

  it('shows a uint32 TWAP window as its raw value with the type stated', () => {
    const data = ('0x3c32faa3' +
      encodeAbiParameters(
        [{ type: 'address' }, { type: 'uint32' }],
        [AUSD_USDC_POOL, 3600]
      ).slice(2)) as Hex;
    const decoded = decoder.decode(batchCall([{ target: GROVE_CONTROLLER, data }]));
    const call = decoded.nested![0]!;
    expect(call.signature).toBe('setTWAPSecondsAgo(address,uint32)');
    expect(paramValue(call, 'twapSecondsAgo')).toBe('3600');
    expect(call.explanation).toContain('TWAP lookback window, in seconds');
  });
});

describe('batch-level checks', () => {
  it('warns when a call forwards ETH', () => {
    const decoded = decoder.decode(
      batchCall([
        {
          target: GROVE_CONTROLLER,
          data: '0xa5b7e02d000000000000000000000000000000000000000000000000000000000000002a',
          value: 1n,
        },
      ])
    );
    expect(decoded.main.warnings!.join('\n')).toContain('forwards ETH');
  });

  it('flags a call with no 4-byte selector', () => {
    const decoded = decoder.decode(batchCall([{ target: GROVE_CONTROLLER, data: '0x' }]));
    expect(decoded.nested![0]!.name).toBe('call with no selector');
    expect(decoded.nested![0]!.riskLevel).toBe('high');
  });

  it('reports trailing calldata rather than decoding around it', () => {
    const clean = batchCall([
      {
        target: GROVE_CONTROLLER,
        data: '0xa5b7e02d000000000000000000000000000000000000000000000000000000000000002a',
      },
    ]);
    const decoded = decoder.decode((clean + 'deadbeef') as Hex);
    expect(decoded.main.warnings!.join('\n')).toMatch(/Extra|trailing/i);
  });

  it('carries no per-call rows, so a call is never listed twice', () => {
    const decoded = decoder.decode(
      batchCall([
        {
          target: GROVE_CONTROLLER,
          data: '0xa5b7e02d000000000000000000000000000000000000000000000000000000000000002a',
        },
        {
          target: GROVE_CONTROLLER,
          data: '0x48d63a13000000000000000000000000000000000000000000000000000000000000002a',
        },
      ])
    );
    expect(decoded.main.signature).toBe('batchCall(address[],bytes[],uint256[])');
    // Only the count. Every other fact about a call belongs to that call.
    expect(decoded.main.parameters.map((p) => p.name)).toEqual(['calls']);
    expect(String(decoded.main.parameters[0]!.value)).toBe('2');
    expect(decoded.nested!.map((call) => call.rawCalldata)).toEqual([
      '0xa5b7e02d000000000000000000000000000000000000000000000000000000000000002a',
      '0x48d63a13000000000000000000000000000000000000000000000000000000000000002a',
    ]);
  });

  it('exposes batchCall and call as supported', () => {
    expect(decoder.getSupportedFunctions()).toEqual(['batchCall', 'call']);
  });
});

/**
 * The PSM and ERC-4626 facets wired on the second Controller at block 26176894,
 * transaction 0x8d5df19c9ba9da856ac5cf7ff7455ba898a077615145b69f2fb0b08ee5be02d4.
 *
 * The swap, deposit, withdraw and redeem payloads are the real Controller
 * calldata of executed transactions from Safe
 * 0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26, nonces 22 to 24. Those
 * transactions use AdministeredAgent.call; here the same bytes are wrapped in
 * batchCall, and the call path is tested separately below.
 */
describe('the PSM and ERC-4626 facets on the second Controller', () => {
  const second = new PAUAdministeredAgentDecoder({
    address: SECOND_AGENT,
    label: 'PAU AdministeredAgent 0x1837505D104F7a6D8b7e19452610B0A3D652EF12',
    network: 'ethereum',
  });
  const one = (data: Hex) => {
    const decoded = second.decode(batchCall([{ target: SECOND_CONTROLLER, data }]));
    return { decoded, call: decoded.nested![0]! };
  };

  it('decodes swapUSDSToUSDC from nonce 22 in USDC, the amount received', () => {
    const { decoded, call } = one(REAL.swapUSDSToUSDC);
    expect(call.signature).toBe('swapUSDSToUSDC(uint256)');
    expect(call.explanation).toMatch(bullet('Call selector (sent)', '0x3f45168c'));
    expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0x5acb7053'));
    expect(call.explanation).toMatch(bullet('Facet', `${PSM_FACET} (PSMFacet)`));
    expect(call.explanation).toMatch(
      bullet('Integration id', '0x50534d5f46414345540000000000000000000000000000000000000000000000 (PSM_FACET)')
    );
    expect(paramValue(call, 'usdcAmount')).toBe('1000000000000 = 1,000,000 USDC');
    expect(call.explanation).toContain('usdcAmount is the USDC received, not the USDS spent');
    expect(call.riskLevel).toBe('medium');
    expect(decoded.generalWarnings).toBeUndefined();
  });

  it('decodes swapUSDCToUSDS in USDC, the amount spent', () => {
    const data = ('0x8c88adef' +
      encodeAbiParameters([{ type: 'uint256' }], [250_000_000_000n]).slice(2)) as Hex;
    const { call } = one(data);
    expect(call.signature).toBe('swapUSDCToUSDS(uint256)');
    expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0x115c48d5'));
    expect(paramValue(call, 'usdcAmount')).toBe('250000000000 = 250,000 USDC');
    expect(call.explanation).not.toContain('not the USDS spent');
  });

  it('decodes deposit from nonce 22: vault first, asset amount unscaled, shares a minimum', () => {
    const { call } = one(REAL.deposit);
    expect(call.signature).toBe('deposit(address,uint256,uint256)');
    expect(call.explanation).toMatch(bullet('Call selector (sent)', '0xfc78974a'));
    expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0x0efe6a8b'));
    expect(call.explanation).toMatch(bullet('Facet', `${ERC4626_FACET} (ERC4626Facet)`));
    expect(call.explanation).toMatch(
      bullet('Integration id', '0x455243343632365f464143455400000000000000000000000000000000000000 (ERC4626_FACET)')
    );
    expect(paramValue(call, 'token')).toBe(OSERO_VAULT);
    // The asset is token.asset(), which the calldata does not carry. A bare
    // integer keeps the UI's decimals picker live.
    expect(call.parameters.find(p => p.name === 'amount')!.value).toBe(1_000_000_000_000n);
    expect(call.parameters.find(p => p.name === 'minSharesOut')!.value).toBe(995882889672435604123488n);
    expect(call.explanation).toContain('token is the ERC-4626 vault, not the asset deposited.');
    expect(call.explanation).toContain('amount counts units of the vault asset.');
    expect(call.explanation).toContain(
      `minSharesOut is denominated in the shares of the vault named by parameter 0 (${OSERO_VAULT}).`
    );
  });

  it('decodes withdraw from nonce 23: asset amount, then a maximum on shares burned', () => {
    const { call } = one(REAL.withdraw);
    expect(call.signature).toBe('withdraw(address,uint256,uint256)');
    expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0xb5c5f672'));
    expect(paramValue(call, 'token')).toBe(OSERO_VAULT);
    expect(call.parameters.find(p => p.name === 'amount')!.value).toBe(400_000_000_000n);
    expect(call.parameters.find(p => p.name === 'maxSharesIn')!.value).toBe(399123414920789393195063n);
    expect(call.explanation).toContain('token is the ERC-4626 vault, not the asset withdrawn.');
    expect(call.explanation).toContain('amount counts units of the vault asset.');
    expect(call.explanation).toContain('maxSharesIn is denominated in the shares of the vault');
  });

  it('decodes redeem from nonce 24: shares first, then a minimum on assets received', () => {
    const { call } = one(REAL.redeem);
    expect(call.signature).toBe('redeem(address,uint256,uint256)');
    expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0x2b83cccd'));
    expect(paramValue(call, 'token')).toBe(OSERO_VAULT);
    expect(call.parameters.find(p => p.name === 'shares')!.value).toBe(598141792170324408414756n);
    expect(call.parameters.find(p => p.name === 'minAssetsOut')!.value).toBe(599463662533n);
    expect(call.explanation).toContain('token is the ERC-4626 vault, not the asset received.');
    expect(call.explanation).toContain('shares is denominated in the shares of the vault');
    expect(call.explanation).toContain('minAssetsOut counts units of the vault asset.');
  });

  it('scales a share amount when the vault is in the token registry', () => {
    // sUSDS 0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD, 18 decimals in the
    // registry. Shares are the vault's own ERC-20 units, so the vault's decimals
    // apply. The asset amount stays unscaled.
    const SUSDS = '0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD';
    const data = ('0xfc78974a' +
      encodeAbiParameters(
        [{ type: 'address' }, { type: 'uint256' }, { type: 'uint256' }],
        [SUSDS, 10n ** 24n, 95n * 10n ** 22n]
      ).slice(2)) as Hex;
    const { call } = one(data);
    expect(paramValue(call, 'minSharesOut')).toBe('950000000000000000000000 = 950,000 sUSDS');
    expect(call.parameters.find(p => p.name === 'amount')!.value).toBe(10n ** 24n);
  });

  it('renders the rate setMaxExchangeRate stores, matching the value set on chain', () => {
    // The wiring spell set 2000000000000000000000000 for this vault: 2 USDC
    // (6 decimals) per share (18 decimals), so 1e36 * 2e6 / 1e18.
    const { decoded, call } = one(setMaxExchangeRate(OSERO_VAULT, 10n ** 18n, 2_000_000n));
    expect(call.signature).toBe('setMaxExchangeRate(address,uint256,uint256)');
    expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0x7011df99'));
    expect(paramValue(call, 'token')).toBe(OSERO_VAULT);
    expect(call.parameters.find(p => p.name === 'shares')!.value).toBe(10n ** 18n);
    expect(call.parameters.find(p => p.name === 'maxExpectedAssets')!.value).toBe(2_000_000n);
    expect(call.explanation).toContain(
      'Stores a max exchange rate of 1e36 * 2000000 / 1000000000000000000 = ' +
        '2000000000000000000000000, rounded down.'
    );
    expect(call.explanation).toContain('Moves no funds.');
    expect(call.explanation).toContain('Requires DEFAULT_ADMIN_ROLE, not ALLOCATOR_ROLE.');
    expect(call.warnings).toEqual([]);
    expect(decoded.main.riskLevel).toBe('medium');
  });

  it('warns that maxExpectedAssets 0 blocks deposits rather than removing the cap', () => {
    const { decoded, call } = one(setMaxExchangeRate(OSERO_VAULT, 10n ** 18n, 0n));
    expect(call.explanation).toContain('Stores a max exchange rate of 0');
    expect(call.warnings!.join('\n')).toContain('does NOT remove the cap');
    // The UI renders the batch's warnings, not a nested call's.
    expect(decoded.main.warnings!.join('\n')).toContain('does NOT remove the cap');
  });

  it('warns that shares 0 with non-zero assets reverts', () => {
    const { call } = one(setMaxExchangeRate(OSERO_VAULT, 0n, 1n));
    expect(call.warnings!.join('\n')).toContain('ERC4626Facet/zero-shares');
  });

  it('decodes every new call in one batch with a single frozen-table caveat', () => {
    const decoded = second.decode(
      batchCall([
        { target: SECOND_CONTROLLER, data: REAL.swapUSDSToUSDC },
        { target: SECOND_CONTROLLER, data: REAL.deposit },
        { target: SECOND_CONTROLLER, data: REAL.withdraw },
        { target: SECOND_CONTROLLER, data: REAL.redeem },
      ])
    );
    expect(decoded.nested!.map(call => call.name)).toEqual([
      'swapUSDSToUSDC',
      'deposit',
      'withdraw',
      'redeem',
    ]);
    expect(decoded.main.riskLevel).toBe('medium');
    expect(decoded.generalWarnings).toBeUndefined();
    expect(decoded.main.warnings!.filter(isPauFrozenTableCaveat)).toHaveLength(1);
  });
});

/**
 * AdministeredAgent.call(address,bytes), `0x1b8b921d`.
 *
 * Every executed transaction that reaches the new facets uses it: Safe
 * 0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26 nonces 22 to 25. The payloads
 * below are those transactions' real calldata.
 */
describe('AdministeredAgent.call', () => {
  const second = new PAUAdministeredAgentDecoder({
    address: SECOND_AGENT,
    label: 'PAU AdministeredAgent 0x1837505D104F7a6D8b7e19452610B0A3D652EF12',
    network: 'ethereum',
  });

  it('decodes nonce 23, a direct call to the agent, as a batch of one', () => {
    expect(second.canDecode(SECOND_AGENT, REAL_NONCE_23)).toBe(true);
    const decoded = second.decode(REAL_NONCE_23);

    expect(decoded.isMulticall).toBe(true);
    expect(decoded.main.name).toBe('call');
    expect(decoded.main.signature).toBe('call(address,bytes)');
    expect(decoded.main.parameters).toEqual([]);
    expect(decoded.generalWarnings).toBeUndefined();
    expect(decoded.main.warnings!.filter(isPauFrozenTableCaveat)).toHaveLength(1);

    expect(decoded.nested).toHaveLength(1);
    const withdraw = decoded.nested![0]!;
    expect(withdraw.signature).toBe('withdraw(address,uint256,uint256)');
    expect(withdraw.target).toBe(SECOND_CONTROLLER);
    expect(withdraw.rawCalldata).toBe(REAL.withdraw);
    expect(paramValue(withdraw, 'token')).toBe(OSERO_VAULT);
  });

  it('decodes nonce 24, redeem', () => {
    const decoded = second.decode(REAL_NONCE_24);
    expect(decoded.nested![0]!.signature).toBe('redeem(address,uint256,uint256)');
    expect(decoded.nested![0]!.rawCalldata).toBe(REAL.redeem);
  });

  it('decodes each agent call inside the nonce 22 MultiSend', () => {
    const inner = decodeMultiSend(REAL_NONCE_22);
    expect(inner).not.toBeNull();
    const agentCalls = inner!.filter(item => item.to.toLowerCase() === SECOND_AGENT.toLowerCase());
    expect(agentCalls).toHaveLength(3);
    const names = agentCalls.map(item => {
      expect(second.canDecode(item.to as Address, item.data as Hex)).toBe(true);
      return second.decode(item.data as Hex).nested![0]!.name;
    });
    expect(names).toEqual(['mint', 'swapUSDSToUSDC', 'deposit']);
  });

  it('states that call forwards the ETH sent to the agent, not a number', () => {
    // msg.value is not in the calldata. A "0 wei" here would be a guess.
    const call = second.decode(REAL_NONCE_23).nested![0]!;
    expect(call.explanation).toMatch(
      bullet('ETH value', 'the value sent to the AdministeredAgent, which call forwards in full')
    );
    expect(call.explanation).not.toContain('0 wei');
  });

  it('refuses to name a call selector the table does not hold', () => {
    const data = encodeFunctionData({
      abi: CALL_ABI,
      functionName: 'call',
      args: [SECOND_CONTROLLER, '0xdeadbeef0000000000000000000000000000000000000000000000000000000000000001'],
    });
    const decoded = second.decode(data);
    expect(decoded.nested![0]!.name).toBe('unknown call selector');
    expect(decoded.main.riskLevel).toBe('high');
    expect(decoded.main.warnings!.join('\n')).toContain('0xdeadbeef');
  });

  it('never reports a call it cannot name as anything below high risk', () => {
    // Every way the inner Controller call can be unrecognised: a selector that
    // is on no frozen table at all, a real selector of the OTHER Controller,
    // a target with no frozen table, and calldata with no selector. Each must
    // reach the same high-risk state, with its warning lifted onto the outer
    // call, which is the list the UI renders.
    const cases: Array<{ target: Address; data: Hex; name: string; mustMention: string }> = [
      { target: SECOND_CONTROLLER, data: '0xdeadbeef', name: 'unknown call selector', mustMention: '0xdeadbeef' },
      // 0xe4696d83 is Grove's BasinFacet.deposit. It is not wired on the second Controller.
      {
        target: SECOND_CONTROLLER,
        data: '0xe4696d830000000000000000000000000000000000000000000000000000000000000001',
        name: 'unknown call selector',
        mustMention: '0xe4696d83',
      },
      {
        target: '0x0DD65461610Fe5b65cE50A870B10ED0F3d24d8C2',
        data: REAL.withdraw,
        name: 'unknown Controller',
        mustMention: '0x0DD65461610Fe5b65cE50A870B10ED0F3d24d8C2',
      },
      { target: SECOND_CONTROLLER, data: '0x', name: 'call with no selector', mustMention: SECOND_CONTROLLER },
    ];
    for (const { target, data, name, mustMention } of cases) {
      const encoded = encodeFunctionData({ abi: CALL_ABI, functionName: 'call', args: [target, data] });
      expect(second.canDecode(SECOND_AGENT, encoded)).toBe(true);
      const decoded = second.decode(encoded);
      const inner = decoded.nested![0]!;
      expect(inner.name).toBe(name);
      expect(inner.riskLevel).toBe('high');
      expect(inner.parameters).toEqual([]);
      expect(inner.rawCalldata).toBe(data);
      expect(decoded.main.riskLevel).toBe('high');
      expect(decoded.main.warnings!.join('\n')).toContain(mustMention);
    }
  });

  it('reports trailing calldata on call rather than decoding around it', () => {
    const decoded = second.decode((REAL_NONCE_23 + 'deadbeef') as Hex);
    expect(decoded.main.warnings!.join('\n')).toMatch(/Extra|trailing/i);
    expect(decoded.main.riskLevel).toBe('medium');
  });

  it('marks trailing bytes on the outer call, so the CLI withholds its all-clear', () => {
    const data = (REAL_NONCE_23 + 'deadbeef') as Hex;
    const decoded = second.decode(data);
    expect(decoded.main.trailingCalldata).toBe('0xdeadbeef');
    expect(isCallFullyDecoded({ data, custom: decoded, decoded: false })).toBe(false);
  });

  it('marks trailing bytes inside the forwarded Controller call (review probe case 8)', () => {
    // mint(1000000000000000000000000) with one 0xff byte appended. The outer
    // call re-encodes exactly, because the extra byte is inside `data`.
    const mint = '0xa5b7e02d00000000000000000000000000000000000000000000d3c21bcecceda1000000';
    const data = encodeFunctionData({ abi: CALL_ABI, functionName: 'call', args: [SECOND_CONTROLLER, `${mint}ff`] });
    const decoded = second.decode(data);
    expect(decoded.main.trailingCalldata).toBeUndefined();
    expect(decoded.nested![0]!.trailingCalldata).toBe('0xff');
    expect(isCallFullyDecoded({ data, custom: decoded, decoded: false })).toBe(false);
  });

  it('leaves real nonce 23 unmarked', () => {
    const decoded = second.decode(REAL_NONCE_23);
    expect(decoded.main.trailingCalldata).toBeUndefined();
    expect(decoded.nested!.every(call => call.trailingCalldata === undefined)).toBe(true);
    expect(isCallFullyDecoded({ data: REAL_NONCE_23, custom: decoded, decoded: false })).toBe(true);
  });
});

/**
 * The TransferAsset, CCTP and NFAT prime facets on the second Controller,
 * reported in issue #23. Every payload is synthetic, built from the facet ABI
 * verified on Sourcify.
 */
describe('the TransferAsset, CCTP and NFAT prime facets on the second Controller', () => {
  const TRANSFER_ASSET_FACET = '0x4DA7608C331b8f135df5b985018933780eCd089D';
  const CCTP_FACET = '0xADf62692340e46EF90336f2e75ce3b37f1148873';
  const NFAT_PRIME_FACET = '0x74d139d6e730F29D62F2Acc6A3b59dF2f2d6D9A8';
  const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
  /** Synthetic addresses, not in the token registry. */
  const DESTINATION = getAddress('0x' + 'ab'.repeat(20));
  const FACILITY = getAddress('0x' + 'cd'.repeat(20));
  /** The mint recipient stored for CCTP domain 6, read through getDomainParameters on 2026-12-16. */
  const DOMAIN_6_RECIPIENT = '0x00000000000000000000000061ee4c5157ac876d1f5132dc6832ac4896f533c9';
  /** An ERC-20 transfer, used as an opaque subscribe payload. */
  const PAYLOAD = encodeFunctionData({
    abi: parseAbi(['function transfer(address to, uint256 amount)']),
    functionName: 'transfer',
    args: [DESTINATION, 123n],
  });

  const second = new PAUAdministeredAgentDecoder({
    address: SECOND_AGENT,
    label: 'PAU AdministeredAgent 0x1837505D104F7a6D8b7e19452610B0A3D652EF12',
    network: 'ethereum',
  });

  /** Controller calldata: a call selector followed by ABI-encoded arguments. */
  const wired = (callSelector: string, types: string[], values: unknown[]): Hex =>
    (callSelector +
      encodeAbiParameters(
        types.map(type => ({ type })),
        values
      ).slice(2)) as Hex;

  const CALLS = {
    transferAsset: wired('0x56ebb17a', ['address', 'address', 'uint256'], [USDC, DESTINATION, 5_000_000_000n]),
    cctpTransfer: wired('0xd82592c1', ['uint256', 'uint32', 'uint64'], [10_000_000_000n, 6, 0n]),
    setDomainParameters: wired(
      '0x6969ad0b',
      ['uint32', 'bytes32', 'uint32', 'uint32'],
      [6, DOMAIN_6_RECIPIENT, 0, 5]
    ),
    subscribe: wired('0xe2f5e974', ['address', 'uint256', 'bytes'], [FACILITY, 10n ** 24n, PAYLOAD]),
    withdraw: wired('0xba6cfa89', ['address', 'uint256'], [FACILITY, 4n * 10n ** 23n]),
    collect: wired('0x440a8b3b', ['address', 'uint256', 'uint256'], [FACILITY, 7n, 3n * 10n ** 23n]),
  } as const;

  const viaBatch = (data: Hex) => {
    const decoded = second.decode(batchCall([{ target: SECOND_CONTROLLER, data }]));
    return { decoded, call: decoded.nested![0]! };
  };
  const viaCall = (data: Hex) => {
    const encoded = encodeFunctionData({ abi: CALL_ABI, functionName: 'call', args: [SECOND_CONTROLLER, data] });
    expect(second.canDecode(SECOND_AGENT, encoded)).toBe(true);
    const decoded = second.decode(encoded);
    return { decoded, call: decoded.nested![0]! };
  };

  it('decodes TransferAssetFacet.transfer and scales the amount by the asset', () => {
    const { decoded, call } = viaBatch(CALLS.transferAsset);
    expect(call.signature).toBe('transfer(address,address,uint256)');
    expect(call.explanation).toMatch(bullet('Call selector (sent)', '0x56ebb17a'));
    expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0xbeabacc8'));
    expect(call.explanation).toMatch(bullet('Facet', `${TRANSFER_ASSET_FACET} (TransferAssetFacet)`));
    expect(call.explanation).toMatch(
      bullet(
        'Integration id',
        '0x5452414e534645525f41535345545f4641434554000000000000000000000000 (TRANSFER_ASSET_FACET)'
      )
    );
    expect(paramValue(call, 'asset')).toBe(USDC);
    expect(paramValue(call, 'destination')).toBe(DESTINATION);
    expect(paramValue(call, 'amount')).toBe('5000000000 = 5,000 USDC');
    expect(call.explanation).toContain('Sends asset from the ALMProxy.');
    expect(call.warnings).toEqual([]);
    expect(call.riskLevel).toBe('medium');
    expect(decoded.generalWarnings).toBeUndefined();
  });

  it('leaves a TransferAssetFacet amount unscaled when the asset is not in the registry', () => {
    const data = wired('0x56ebb17a', ['address', 'address', 'uint256'], [FACILITY, DESTINATION, 42n]);
    const { call } = viaBatch(data);
    expect(call.parameters.find(p => p.name === 'amount')!.value).toBe(42n);
    expect(call.explanation).toContain(
      `amount is denominated in the asset named by parameter 0 (${FACILITY}).`
    );
  });

  it('decodes CCTPFacet.transfer with the amount in USDC and the recipient not in the call', () => {
    const { call } = viaBatch(CALLS.cctpTransfer);
    expect(call.signature).toBe('transfer(uint256,uint32,uint64)');
    expect(call.explanation).toMatch(bullet('Call selector (sent)', '0xd82592c1'));
    expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0xb9bbdcf2'));
    expect(call.explanation).toMatch(bullet('Facet', `${CCTP_FACET} (CCTPFacet)`));
    expect(call.explanation).toMatch(
      bullet('Integration id', '0x434354505f464143455400000000000000000000000000000000000000000000 (CCTP_FACET)')
    );
    expect(paramValue(call, 'amount')).toBe('10000000000 = 10,000 USDC');
    expect(paramValue(call, 'destinationDomain')).toBe('6');
    expect(call.parameters.find(p => p.name === 'feeCapRate')!.value).toBe(0n);
    expect(call.explanation).toContain(
      'The facet reads the mint recipient from the parameters stored for destinationDomain.'
    );
    expect(call.explanation).toContain('The call reverts if no recipient is set for destinationDomain.');
    expect(call.explanation).toContain('not a chain id');
    expect(call.explanation).toContain('Fees: at most 0 basis points of the amount.');
    expect(call.explanation).toContain(
      'Before signing, read getDomainParameters(6) through call selector 0x3c7020e9 on the ' +
        'Controller to see the recipient.'
    );
    expect(call.riskLevel).toBe('medium');
  });

  it('states the CCTP fee cap for the whole transfer', () => {
    // 1,000,000 USDC at 5 basis points. Each burn caps its fee at
    // burn * 5 / 10000, rounded down, so the total is at most 500 USDC.
    const data = wired('0xd82592c1', ['uint256', 'uint32', 'uint64'], [1_000_000_000_000n, 6, 5n]);
    const { call } = viaBatch(data);
    expect(call.explanation).toContain('Fees: at most 5 basis points of the amount.');
    expect(call.explanation).toContain(
      'That is at most 500000000 = 500 USDC in total, across every burn of this transfer.'
    );
    expect(call.warnings).toEqual([]);
  });

  it('rounds the CCTP fee cap down, as the facet does', () => {
    const data = wired('0xd82592c1', ['uint256', 'uint32', 'uint64'], [19_999n, 6, 5n]);
    const { call } = viaBatch(data);
    expect(call.explanation).toContain('That is at most 9 = 0.000009 USDC in total');
  });

  it('decodes CCTPFacet.setDomainParameters with the bytes32 recipient in full', () => {
    const { decoded, call } = viaBatch(CALLS.setDomainParameters);
    expect(call.signature).toBe('setDomainParameters(uint32,bytes32,uint32,uint32)');
    expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0x0f32bb10'));
    expect(paramValue(call, 'destinationDomain')).toBe('6');
    expect(paramValue(call, 'recipient')).toBe(DOMAIN_6_RECIPIENT);
    // The low 20 bytes, checksummed, as its own row after recipient.
    expect(call.parameters.map(p => p.name)).toEqual([
      'destinationDomain',
      'recipient',
      'mintRecipient',
      'minFeeCapRate',
      'maxFeeCapRate',
    ]);
    expect(call.parameters[2]).toEqual({
      name: 'mintRecipient',
      type: 'address',
      value: '0x61ee4C5157AC876D1F5132Dc6832AC4896F533C9',
    });
    expect(call.explanation).toContain('mintRecipient is the address in the low 20 bytes of recipient.');
    expect(paramValue(call, 'minFeeCapRate')).toBe('0');
    expect(paramValue(call, 'maxFeeCapRate')).toBe('5');
    expect(call.explanation).toContain('Moves no funds.');
    expect(call.explanation).toContain(
      'Later transfers to destinationDomain mint to this recipient until another ' +
        'setDomainParameters for destinationDomain replaces it.'
    );
    expect(call.explanation).toContain('recipient is a bytes32-encoded address on the destination chain.');
    expect(call.explanation).toContain('Requires DEFAULT_ADMIN_ROLE, not ALLOCATOR_ROLE.');
    expect(call.warnings).toEqual([]);
    expect(decoded.main.riskLevel).toBe('medium');
  });

  it('shows only the bytes32 when its high 12 bytes are not zero', () => {
    const recipient = `0x01${'00'.repeat(11)}61ee4c5157ac876d1f5132dc6832ac4896f533c9`;
    const data = wired('0x6969ad0b', ['uint32', 'bytes32', 'uint32', 'uint32'], [6, recipient, 0, 5]);
    const { call } = viaBatch(data);
    expect(paramValue(call, 'recipient')).toBe(recipient);
    expect(call.parameters.map(p => p.name)).not.toContain('mintRecipient');
    expect(call.explanation).not.toContain('low 20 bytes');
  });

  it('decodes NFATPrimeFacet.subscribe and shows the data payload in full', () => {
    const { call } = viaBatch(CALLS.subscribe);
    expect(call.signature).toBe('subscribe(address,uint256,bytes)');
    expect(call.explanation).toMatch(bullet('Call selector (sent)', '0xe2f5e974'));
    expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0xd0804281'));
    expect(call.explanation).toMatch(bullet('Facet', `${NFAT_PRIME_FACET} (NFATPrimeFacet)`));
    expect(call.explanation).toMatch(
      bullet('Integration id', '0x4e4641545f5052494d455f464143455400000000000000000000000000000000 (NFAT_PRIME_FACET)')
    );
    expect(paramValue(call, 'facility')).toBe(FACILITY);
    expect(call.parameters.find(p => p.name === 'amount')!.value).toBe(10n ** 24n);
    // The complete payload, not a prefix, and not decoded as a call.
    expect(paramValue(call, 'data')).toBe(PAYLOAD);
    expect(call.rawCalldata).toBe(CALLS.subscribe);
    expect(call.explanation).toContain(
      'The ALMProxy approves facility to pull up to amount of facility.gem(). The ALMProxy then ' +
        'calls facility.subscribe(amount, data). The facet then resets the approval to 0. This ' +
        'decoder does not decode data.'
    );
    expect(call.explanation).not.toContain('facility is the NFAT facility');
    expect(call.explanation).toContain('amount counts units of the facility gem token.');
  });

  it('keeps NFATPrimeFacet.withdraw apart from AaveFacet.withdraw, which shares its delegate selector', () => {
    const AAVE_FACET = '0x8CE890A96a193ff2DD4B2eA3C682326F655f6b62';
    const aaveWithdraw = wired('0xdb42c44d', ['address', 'uint256'], [FACILITY, 1n]);
    const decoded = second.decode(
      batchCall([
        { target: SECOND_CONTROLLER, data: CALLS.withdraw },
        { target: SECOND_CONTROLLER, data: aaveWithdraw },
      ])
    );
    const [nfat, aave] = decoded.nested!;
    for (const call of [nfat!, aave!]) {
      expect(call.signature).toBe('withdraw(address,uint256)');
      expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0xf3fef3a3'));
    }
    expect(nfat!.explanation).toMatch(bullet('Call selector (sent)', '0xba6cfa89'));
    expect(nfat!.explanation).toMatch(bullet('Facet', `${NFAT_PRIME_FACET} (NFATPrimeFacet)`));
    expect(nfat!.explanation).toContain('Withdraws queued subscribed capital that is not yet issued.');
    expect(nfat!.explanation).toContain('amount counts units of the facility gem token.');
    expect(aave!.explanation).toMatch(bullet('Facet', `${AAVE_FACET} (AaveFacet)`));
    expect(aave!.explanation).toContain('amount counts units of the aToken.');
    expect(aave!.explanation).not.toContain('facility');
  });

  it('decodes NFATPrimeFacet.collect with tokenId as a bare identifier', () => {
    const { call } = viaBatch(CALLS.collect);
    expect(call.signature).toBe('collect(address,uint256,uint256)');
    expect(call.explanation).toMatch(bullet('Delegate selector (executed)', '0xacc10f11'));
    expect(call.parameters.find(p => p.name === 'tokenId')!.value).toBe(7n);
    expect(call.parameters.find(p => p.name === 'amount')!.value).toBe(3n * 10n ** 23n);
    expect(call.explanation).toContain('Collects repaid capital from the issued NFAT position tokenId.');
    expect(call.explanation).toContain('amount counts units of the facility gem token.');
    expect(call.explanation).not.toContain('tokenId counts');
  });

  it('decodes each rendered function through AdministeredAgent.call as a batch of one', () => {
    const expected: Record<keyof typeof CALLS, string> = {
      transferAsset: 'transfer(address,address,uint256)',
      cctpTransfer: 'transfer(uint256,uint32,uint64)',
      setDomainParameters: 'setDomainParameters(uint32,bytes32,uint32,uint32)',
      subscribe: 'subscribe(address,uint256,bytes)',
      withdraw: 'withdraw(address,uint256)',
      collect: 'collect(address,uint256,uint256)',
    };
    for (const [key, data] of Object.entries(CALLS) as Array<[keyof typeof CALLS, Hex]>) {
      const { decoded, call } = viaCall(data);
      expect(decoded.main.signature).toBe('call(address,bytes)');
      expect(decoded.nested).toHaveLength(1);
      expect(call.signature).toBe(expected[key]);
      expect(call.target).toBe(SECOND_CONTROLLER);
      expect(call.rawCalldata).toBe(data);
      expect(call.explanation).toMatch(
        bullet('ETH value', 'the value sent to the AdministeredAgent, which call forwards in full')
      );
      expect(call.riskLevel).toBe('medium');
      expect(decoded.generalWarnings).toBeUndefined();
      expect(decoded.main.warnings!.filter(isPauFrozenTableCaveat)).toHaveLength(1);
      expect(isCallFullyDecoded({ data: encodeCall(data), custom: decoded, decoded: false })).toBe(true);
    }
  });

  it('decodes all six in one batchCall with a single frozen-table caveat', () => {
    const decoded = second.decode(
      batchCall(Object.values(CALLS).map(data => ({ target: SECOND_CONTROLLER, data })))
    );
    expect(decoded.nested!.map(call => call.name)).toEqual([
      'transfer',
      'transfer',
      'setDomainParameters',
      'subscribe',
      'withdraw',
      'collect',
    ]);
    expect(decoded.main.riskLevel).toBe('medium');
    expect(decoded.generalWarnings).toBeUndefined();
    expect(decoded.main.warnings!.filter(isPauFrozenTableCaveat)).toHaveLength(1);
  });

  it('decodes a new view selector through the generic table entry, at low risk', () => {
    // usdc() on CCTPFacet, call selector 0x3520c914.
    const { call } = viaBatch('0x3520c914');
    expect(call.signature).toBe('usdc()');
    expect(call.explanation).toMatch(bullet('Facet', `${CCTP_FACET} (CCTPFacet)`));
    expect(call.parameters).toEqual([]);
    expect(call.riskLevel).toBe('low');
  });

  it('marks trailing bytes inside a forwarded subscribe', () => {
    const data = encodeCall(`${CALLS.subscribe}ff` as Hex);
    const decoded = second.decode(data);
    expect(decoded.main.trailingCalldata).toBeUndefined();
    expect(decoded.nested![0]!.trailingCalldata).toBe('0xff');
    expect(isCallFullyDecoded({ data, custom: decoded, decoded: false })).toBe(false);
  });

  it('refuses a non-canonical TransferAssetFacet.transfer as a re-encode mismatch', () => {
    // The destination word carries a non-zero byte above its 20-byte address.
    // The decoder reads the low 20 bytes, so the decoded call re-encodes to
    // different bytes than the calldata.
    const canonical = CALLS.transferAsset.slice(10);
    const dirty = `0x56ebb17a${canonical.slice(0, 64)}01${canonical.slice(66)}` as Hex;
    const { decoded, call } = viaBatch(dirty);
    expect(call.riskLevel).toBe('high');
    expect(call.warnings!.join('\n')).toContain('DECODED DATA DOES NOT MATCH RAW CALLDATA');
    expect(decoded.main.riskLevel).toBe('high');
    expect(decoded.generalWarnings!.join('\n')).toContain('DECODED DATA DOES NOT MATCH RAW CALLDATA');
  });

  it('still flags the Controller call in a one-layer decoding of call, for an agent no decoder covers', () => {
    // The Safe API decodes AdministeredAgent.call as (address, bytes). The
    // forwarded-call rule applies to that one-layer decoding and names the
    // Controller call in full. The PAU decoder replaces it for a registered
    // agent, and shows the subscribe payload in full as a decoded argument.
    const calls = findForwardedCalls([
      { name: 'target', type: 'address', value: SECOND_CONTROLLER },
      { name: 'data', type: 'bytes', value: CALLS.subscribe },
    ]);
    expect(calls).toEqual([
      {
        param: 'data',
        index: null,
        path: 'data',
        target: SECOND_CONTROLLER,
        selector: '0xe2f5e974',
        calldata: CALLS.subscribe,
      },
    ]);
  });

  it('counts no finding for a decoded PAU batch, so the verdict shows zero warnings', () => {
    // The UI verdict and the CLI verdict both count treeFindings. The frozen
    // table note is on the batch, and the CLI prints it, but it is not a finding.
    const decoded = second.decode(
      batchCall(Object.values(CALLS).map(data => ({ target: SECOND_CONTROLLER, data })))
    );
    expect(decoded.main.warnings!.filter(isPauFrozenTableCaveat)).toHaveLength(1);
    expect(treeFindings(decoded)).toEqual({ high: [], medium: [] });
    expect(hasOwnFinding(decoded.main)).toBe(false);
  });

  it('still counts a real finding beside the frozen table note', () => {
    const decoded = second.decode(
      batchCall([
        { target: SECOND_CONTROLLER, data: CALLS.transferAsset },
        { target: SECOND_CONTROLLER, data: setMaxExchangeRate(OSERO_VAULT, 10n ** 18n, 0n) },
      ])
    );
    const findings = treeFindings(decoded);
    expect(findings.high).toEqual([]);
    expect(findings.medium.map(call => call.name)).toEqual(['batchCall', 'setMaxExchangeRate']);
  });

  /** AdministeredAgent.call(SECOND_CONTROLLER, data). */
  function encodeCall(data: Hex): Hex {
    return encodeFunctionData({ abi: CALL_ABI, functionName: 'call', args: [SECOND_CONTROLLER, data] });
  }
});

/** The rendered value of one named parameter, as a string. */
function paramValue(call: { parameters: Array<{ name: string; value: unknown }> }, name: string): string {
  const param = call.parameters.find(candidate => candidate.name === name);
  if (!param) throw new Error(`no parameter named ${name}`);
  return String(param.value);
}
