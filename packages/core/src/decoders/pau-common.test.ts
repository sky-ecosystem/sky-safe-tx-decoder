/**
 * Tests for the shared PAU helpers.
 *
 * The max-slippage cases are the point of this file. The value is stored
 * INVERTED relative to the usual convention: it is the minimum acceptable
 * fraction of expected output, not the deviation allowed — so both readings of
 * the number fail dangerously in opposite directions. `0` is the worst of them:
 * the facet rejects it with max-slippage-not-set, and a signer applying the
 * usual convention reads it as maximum safety.
 */

import { describe, it, expect } from 'vitest';
import type { Hex } from 'viem';
import {
  comparePauDispatch,
  describeCctpDomain,
  describeCctpTransfer,
  describeMaxExchangeRate,
  describeMaxSlippage,
  pauDispatchMismatchRows,
  describePsmUsdsSpent,
  findPauControllerTable,
  isPauFrozenTableCaveat,
  pauFrozenTableCaveat,
  formatPauTableDate,
  findPauWire,
  readPauAmount,
  type PauWire,
} from './pau-common.js';
import { PAU_DISPATCH_TABLES } from './pau-dispatch-table.js';
import { hasOwnFinding, treeFindings } from './tree-common.js';
import type { DecodedFunction } from './types.js';

const GROVE_CONTROLLER = '0xbf83F5974B932c7D842254042717D6A2706CE5eE';
const UNISWAP_V3_FACET = '0x445D9Dc752F269Be48250f1A180CAC4c61cE4bab';
const USDS = '0xdC035D45d973E3EC169d2276DDab16f1e407384F';
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';

const groveTable = findPauControllerTable(PAU_DISPATCH_TABLES, GROVE_CONTROLLER)!;

describe('describeMaxSlippage', () => {
  it('reads 0.999e18 as a 0.1% tolerance, not 99.9% slippage', () => {
    const reading = describeMaxSlippage(999000000000000000n, 'deposits');
    expect(reading.value).toBe('999000000000000000');
    expect(reading.meaning).toContain('at least 99.9% of the expected amount');
    expect(reading.meaning).toContain('The tolerance is 0.1%.');
    expect(reading.short).toBe('a 0.1% tolerance');
    expect(reading.warning).toBeUndefined();
  });

  it('reads 1e18 as no slippage allowed', () => {
    const reading = describeMaxSlippage(1000000000000000000n, 'deposits');
    expect(reading.value).toBe('1000000000000000000');
    expect(reading.meaning).toContain('The setting does not allow slippage.');
    expect(reading.short).toBe('an exact match of the expected amount');
  });

  it('reads 0 as the unconfigured state, not zero tolerance', () => {
    const reading = describeMaxSlippage(0n, 'deposits');
    expect(reading.value).toBe('0');
    expect(reading.row).toBe('0');
    expect(reading.warning).toBe('⚠️ With max slippage 0, deposits through the Controller revert.');
    expect(reading.short).toBe('0, the unset state');
    expect(describeMaxSlippage(0n, 'addLiquidity and removeLiquidity').warning).toBe(
      '⚠️ With max slippage 0, addLiquidity and removeLiquidity through the Controller revert.'
    );
  });

  it('states the value and its meaning in one row', () => {
    expect(describeMaxSlippage(999000000000000000n, 'deposits').row).toBe(
      '999000000000000000. The result must be at least 99.9% of the expected amount. The tolerance is 0.1%.'
    );
  });

  it('warns when the value is above 1e18, which reverts every call', () => {
    const reading = describeMaxSlippage(1000000000000000001n, 'deposits');
    expect(reading.warning).toBe(
      '⚠️ A max slippage above 1e18 requires more than the expected amount. Operations that read it can revert.'
    );
  });

  it('states the percentage exactly, without rounding', () => {
    // A truncating rendering showed 1e18 - 1 as a 0% tolerance.
    const nearlyExact = describeMaxSlippage(999999999999999999n, 'deposits');
    expect(nearlyExact.short).toBe('a 0.0000000000000001% tolerance');
    expect(nearlyExact.meaning).toBe(
      'The result must be at least 99.9999999999999999% of the expected amount. ' +
        'The tolerance is 0.0000000000000001%.'
    );
    const tiny = describeMaxSlippage(1n, 'deposits');
    expect(tiny.meaning).toBe(
      'The result must be at least 0.0000000000000001% of the expected amount. ' +
        'The tolerance is 99.9999999999999999%.'
    );
    expect(describeMaxSlippage(10n ** 11n - 1n, 'deposits').meaning).toContain('at least 0.0000099999999999%');
    expect(describeMaxSlippage(10n ** 18n + 1n, 'deposits').short).toBe('100.0000000000000001% of the expected amount');
    expect(describeMaxSlippage(995000000000000000n, 'deposits').short).toBe('a 0.5% tolerance');
  });

  it('keeps the full raw integer for every case', () => {
    for (const value of [0n, 1n, 999000000000000000n, 10n ** 18n, 10n ** 18n + 1n]) {
      expect(describeMaxSlippage(value, 'deposits').value).toBe(value.toString());
    }
  });
});

describe('readPauAmount', () => {
  it('scales a USDS mint from the facet source', () => {
    const reading = readPauAmount('ethereum', 'USDSFacet', 'mint(uint256)', 0, 5000000000000000000000000n, []);
    expect(reading.scaled).toContain('5000000000000000000000000');
    expect(reading.scaled).toContain('5,000,000 USDS');
    // The symbol stands alone; the address it came from is decoder metadata,
    // not calldata, and any calldata token renders in full as its own parameter.
    expect(reading.scaled).toMatch(/USDS$/);
    // The same amount without the raw integer, for a sentence.
    expect(reading.readable).toBe('5,000,000 USDS');
    expect(reading.note).toBeNull();
  });

  it('scales a PSM swap in USDC, not in the token being received', () => {
    const reading = readPauAmount('ethereum', 'PSMFacet', 'swapUSDCToUSDS(uint256)', 0, 5000000000000n, []);
    expect(reading.scaled).toContain('5,000,000 USDC');
    expect(reading.scaled).toMatch(/USDC$/);
  });

  it('takes a Basin amount from the asset in parameter 1, not the Basin in parameter 0', () => {
    const reading = readPauAmount(
      'ethereum',
      'BasinFacet',
      'deposit(address,address,uint256,uint256)',
      2,
      1000000000000000000n,
      ['0xf08943f817e1F902dEbC884c7B19Ea5764594Ac9', USDS, 1000000000000000000n, 0n]
    );
    expect(reading.scaled).toContain('1 USDS');
    expect(reading.scaled).toMatch(/USDS$/);
  });

  it('states the scale is undetermined for an amount the facet source does not pin', () => {
    const reading = readPauAmount(
      'ethereum',
      'UniswapV3Facet',
      'swap(address,address,uint256,uint256,uint24)',
      3,
      749250000000n,
      []
    );
    expect(reading.scaled).toBeNull();
    // A bare clause. The caller composes the sentence, so the reason is not
    // repeated once per parameter.
    expect(reading.note).toBe('counts units of the token received');
  });

  it('scales a Uniswap v3 swap amountIn by tokenIn, parameter 1', () => {
    const reading = readPauAmount(
      'ethereum',
      'UniswapV3Facet',
      'swap(address,address,uint256,uint256,uint24)',
      2,
      750000000000n,
      ['0xbAFeAd7c60Ea473758ED6c6021505E8BBd7e8E5d', USDC, 750000000000n, 1n, 10]
    );
    expect(reading.scaled).toBe('750000000000 = 750,000 USDC');
    expect(reading.readable).toBe('750,000 USDC');
  });

  it('says nothing about scale for a parameter that is not an amount', () => {
    // addLiquidity's deadline is a unix timestamp and its tokenId is a position
    // identifier. Calling their denomination undetermined would be noise.
    const signature =
      'addLiquidity(address,uint256,(int24,int24),(uint256,uint256),(uint256,uint256),uint256)';
    for (const index of [1, 5]) {
      const reading = readPauAmount('ethereum', 'UniswapV3Facet', signature, index, 1787187563n, []);
      expect(reading.scaled).toBeNull();
      expect(reading.note).toBeNull();
    }
  });

  it('leaves a Basin amount unscaled when the asset is not a known token', () => {
    const reading = readPauAmount(
      'ethereum',
      'BasinFacet',
      'deposit(address,address,uint256,uint256)',
      2,
      1000n,
      ['0xf08943f817e1F902dEbC884c7B19Ea5764594Ac9', '0x1111111111111111111111111111111111111111', 1000n, 0n]
    );
    expect(reading.scaled).toBeNull();
    expect(reading.note).toContain('the asset named by parameter 1');
    expect(reading.note).toContain('0x1111111111111111111111111111111111111111');
  });

  it('does not scale a facet function that shares a name with a denominated one', () => {
    // AaveFacet.deposit(address aToken, uint256 amount) counts the underlying token. The
    // denomination table is keyed by facet name for exactly this reason.
    const reading = readPauAmount('ethereum', 'AaveFacet', 'deposit(address,uint256)', 1, 1000n, []);
    expect(reading.scaled).toBeNull();
    expect(reading.note).toBe('counts units of the underlying token of the aToken');
  });
});

describe('the frozen Grove dispatch table', () => {
  it('holds the 47 call selectors read from the Controller', () => {
    expect(groveTable.wires).toHaveLength(47);
  });

  it('records the block and date it was frozen at', () => {
    expect(groveTable.frozenAtBlock).toBeGreaterThan(0);
    expect(groveTable.frozenAtDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  /**
   * Pinned as literals. The table is generated, so a regeneration that changed
   * one of these silently would otherwise pass — and a changed entry is the one
   * failure mode that produces a confident wrong label rather than no label.
   */
  it('maps call selector 0x140aad6a to setMaxSlippage on the UniswapV3Facet', () => {
    const wire = findPauWire(groveTable, '0x140aad6a')!;
    expect(wire.delegateSelector).toBe('0x73d76dbe');
    expect(wire.signature).toBe('setMaxSlippage(address,uint256)');
    expect(wire.facet).toBe(UNISWAP_V3_FACET);
    expect(wire.facetName).toBe('UniswapV3Facet');
  });

  it('maps call selector 0xa5b7e02d to mint on the USDSFacet', () => {
    const wire = findPauWire(groveTable, '0xa5b7e02d')!;
    expect(wire.delegateSelector).toBe('0xa0712d68');
    expect(wire.signature).toBe('mint(uint256)');
    expect(wire.integrationLabel).toBe('USDS_FACET');
  });

  it('never wires a call selector to its own delegate selector', () => {
    // The whole reason this table has to exist: the selector sent is not the
    // selector executed, so no ABI lookup can resolve one of these calls.
    for (const wire of groveTable.wires) {
      expect(wire.callSelector).not.toBe(wire.delegateSelector);
    }
  });

  it('resolves selectors case-insensitively', () => {
    expect(findPauWire(groveTable, '0x140AAD6A')?.signature).toBe('setMaxSlippage(address,uint256)');
    expect(findPauControllerTable(PAU_DISPATCH_TABLES, GROVE_CONTROLLER.toLowerCase())).toBe(groveTable);
  });

  it('covers the second active Controller as well', () => {
    const other = findPauControllerTable(
      PAU_DISPATCH_TABLES,
      '0x24169Afb34fAe4D4356BC54Bd80319131e35ca38'
    );
    expect(other).toBeDefined();
    expect(other!.wires.length).toBeGreaterThan(0);
  });
});

describe('the frozen table for Controller 0x24169Afb34fAe4D4356BC54Bd80319131e35ca38', () => {
  const second = findPauControllerTable(
    PAU_DISPATCH_TABLES,
    '0x24169Afb34fAe4D4356BC54Bd80319131e35ca38'
  )!;

  it('holds the 55 call selectors read from the Controller', () => {
    // 15 from AAVE_FACET and USDS_FACET. 20 from PSM_FACET and ERC4626_FACET,
    // wired at block 26176894. 10 from CCTP_FACET, wired at block 26478415.
    // 10 from TRANSFER_ASSET_FACET and NFAT_PRIME_FACET, wired at block 26594622.
    expect(second.wires).toHaveLength(55);
  });

  /**
   * The 20 call selectors reported in issue #23, pinned as literals from the
   * issue table. Each row is call selector, delegate selector, signature.
   */
  const ADDED_IN_ISSUE_23 = [
    {
      facet: '0x4DA7608C331b8f135df5b985018933780eCd089D',
      facetName: 'TransferAssetFacet',
      integrationId: '0x5452414e534645525f41535345545f4641434554000000000000000000000000',
      integrationLabel: 'TRANSFER_ASSET_FACET',
      wires: [
        ['0x18cb1daf', '0xa7811f56', 'getTransferRateLimitKey(address,address)'],
        ['0x56ebb17a', '0xbeabacc8', 'transfer(address,address,uint256)'],
        ['0xc58a1a66', '0xffa1ad74', 'VERSION()'],
      ],
    },
    {
      facet: '0xADf62692340e46EF90336f2e75ce3b37f1148873',
      facetName: 'CCTPFacet',
      integrationId: '0x434354505f464143455400000000000000000000000000000000000000000000',
      integrationLabel: 'CCTP_FACET',
      wires: [
        ['0x2c7389a0', '0x62cef4b9', 'DESTINATION_CALLER()'],
        ['0x3520c914', '0x3e413bee', 'usdc()'],
        ['0x3c7020e9', '0xa24e0ef5', 'getDomainParameters(uint32)'],
        ['0x6969ad0b', '0x0f32bb10', 'setDomainParameters(uint32,bytes32,uint32,uint32)'],
        ['0x75ef4015', '0x5bd0f214', 'MIN_FINALITY_THRESHOLD()'],
        ['0x87bd715a', '0xffa1ad74', 'VERSION()'],
        ['0x9bbb03f2', '0x127febbd', 'toCCTPRateLimitKey()'],
        ['0xb2a4d06f', '0x845da79b', 'getToDomainRateLimitKey(uint32)'],
        ['0xd82592c1', '0xb9bbdcf2', 'transfer(uint256,uint32,uint64)'],
        ['0xf9b8d11c', '0xe3329e32', 'cctp()'],
      ],
    },
    {
      facet: '0x74d139d6e730F29D62F2Acc6A3b59dF2f2d6D9A8',
      facetName: 'NFATPrimeFacet',
      integrationId: '0x4e4641545f5052494d455f464143455400000000000000000000000000000000',
      integrationLabel: 'NFAT_PRIME_FACET',
      wires: [
        ['0x43f7b5f5', '0x180c92e7', 'getWithdrawRateLimitKey(address)'],
        ['0x440a8b3b', '0xacc10f11', 'collect(address,uint256,uint256)'],
        ['0x9027aa28', '0xffa1ad74', 'VERSION()'],
        ['0xba6cfa89', '0xf3fef3a3', 'withdraw(address,uint256)'],
        ['0xe2f5e974', '0xd0804281', 'subscribe(address,uint256,bytes)'],
        ['0xe952141a', '0xdf897ee4', 'getSubscribeRateLimitKey(address,address)'],
        ['0xf348434d', '0x5285d449', 'getCollectRateLimitKey(address)'],
      ],
    },
  ] as const;

  it('maps the 20 call selectors from issue #23 to their facets and functions', () => {
    let count = 0;
    for (const { facet, facetName, integrationId, integrationLabel, wires } of ADDED_IN_ISSUE_23) {
      for (const [callSelector, delegateSelector, signature] of wires) {
        const wire = findPauWire(second, callSelector)!;
        expect(wire, callSelector).toBeDefined();
        expect(wire.facet).toBe(facet);
        expect(wire.facetName).toBe(facetName);
        expect(wire.delegateSelector).toBe(delegateSelector);
        expect(wire.signature).toBe(signature);
        expect(wire.integrationId).toBe(integrationId);
        expect(wire.integrationLabel).toBe(integrationLabel);
        count++;
      }
    }
    expect(count).toBe(20);
  });

  it('does not wire any issue #23 call selector on the Grove Controller', () => {
    const grove = findPauControllerTable(PAU_DISPATCH_TABLES, GROVE_CONTROLLER)!;
    for (const { wires } of ADDED_IN_ISSUE_23) {
      for (const [callSelector] of wires) expect(findPauWire(grove, callSelector)).toBeUndefined();
    }
  });

  /** Pinned as literals, for the same reason as the Grove entries above. */
  it('maps the PSM swaps to PSMFacet 0xE4A5dAc768a310cc2316f258901b32E499653064', () => {
    for (const [callSelector, delegateSelector, signature] of [
      ['0x3f45168c', '0x5acb7053', 'swapUSDSToUSDC(uint256)'],
      ['0x8c88adef', '0x115c48d5', 'swapUSDCToUSDS(uint256)'],
    ] as const) {
      const wire = findPauWire(second, callSelector)!;
      expect(wire.facet).toBe('0xE4A5dAc768a310cc2316f258901b32E499653064');
      expect(wire.facetName).toBe('PSMFacet');
      expect(wire.delegateSelector).toBe(delegateSelector);
      expect(wire.signature).toBe(signature);
      expect(wire.integrationId).toBe(
        '0x50534d5f46414345540000000000000000000000000000000000000000000000'
      );
    }
  });

  it('maps the ERC-4626 calls to ERC4626Facet 0x1dCA18608c89174181153E786778705b4A0E1a06', () => {
    for (const [callSelector, delegateSelector, signature] of [
      ['0xfc78974a', '0x0efe6a8b', 'deposit(address,uint256,uint256)'],
      ['0xd04771b8', '0xb5c5f672', 'withdraw(address,uint256,uint256)'],
      ['0xe7accdce', '0x2b83cccd', 'redeem(address,uint256,uint256)'],
      ['0xa3124407', '0x7011df99', 'setMaxExchangeRate(address,uint256,uint256)'],
    ] as const) {
      const wire = findPauWire(second, callSelector)!;
      expect(wire.facet).toBe('0x1dCA18608c89174181153E786778705b4A0E1a06');
      expect(wire.facetName).toBe('ERC4626Facet');
      expect(wire.delegateSelector).toBe(delegateSelector);
      expect(wire.signature).toBe(signature);
      expect(wire.integrationLabel).toBe('ERC4626_FACET');
    }
  });
});

describe('describeMaxExchangeRate', () => {
  it('states the stored rate in full, rounded down', () => {
    // 1e36 * 2e6 / 1e18: 2 USDC per share for an 18-decimal vault over USDC.
    expect(describeMaxExchangeRate(10n ** 18n, 2_000_000n)).toEqual({
      stored:
        'The call stores a max exchange rate of 1e36 * 2000000 / 1000000000000000000 = ' +
        '2000000000000000000000000, rounded down. The rate counts raw asset units per raw ' +
        'share unit.',
      rate: 2000000000000000000000000n,
    });
    expect(describeMaxExchangeRate(3n, 1n).stored).toContain(
      '= 333333333333333333333333333333333333,'
    );
  });

  it('reads maxExpectedAssets 0 as blocking deposits, not as no cap', () => {
    const reading = describeMaxExchangeRate(10n ** 18n, 0n);
    expect(reading.stored).toContain('max exchange rate of 0');
    expect(reading.warning).toContain('does not remove the cap');
  });

  it('reads both arguments 0 the same way, as the facet returns 0 before checking shares', () => {
    expect(describeMaxExchangeRate(0n, 0n).warning).toContain('does not remove the cap');
  });

  it('warns that shares 0 with non-zero assets reverts', () => {
    const reading = describeMaxExchangeRate(0n, 1n);
    expect(reading.stored).toBe('The call reverts. It does not store a rate.');
    expect(reading.rate).toBeUndefined();
    expect(reading.warning).toContain('ERC4626Facet/zero-shares');
  });
});

describe('readPauAmount for ERC4626Facet', () => {
  const VAULT = '0x802148D518A6De2aF866f9A61ffB5e5C39156dB2';
  const SUSDS = '0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD';
  const DEPOSIT = 'deposit(address,uint256,uint256)';

  it('leaves the asset amount unscaled and names its unit', () => {
    const reading = readPauAmount('ethereum', 'ERC4626Facet', DEPOSIT, 1, 10n ** 12n, [VAULT, 10n ** 12n, 1n]);
    expect(reading).toEqual({ scaled: null, readable: null, note: 'counts units of the vault asset' });
  });

  it('denominates shares in the vault named by parameter 0', () => {
    const unknown = readPauAmount('ethereum', 'ERC4626Facet', DEPOSIT, 2, 5n, [VAULT, 1n, 5n]);
    expect(unknown.scaled).toBeNull();
    expect(unknown.note).toBe(`is denominated in the shares of the vault named by parameter 0 (${VAULT})`);

    const known = readPauAmount('ethereum', 'ERC4626Facet', DEPOSIT, 2, 10n ** 18n, [SUSDS, 1n, 10n ** 18n]);
    expect(known).toEqual({ scaled: '1000000000000000000 = 1 sUSDS', readable: '1 sUSDS', note: null });
  });

  it('does not borrow the Basin or Aave denominations for a same-named function', () => {
    const reading = readPauAmount('ethereum', 'ERC4626Facet', 'withdraw(address,uint256,uint256)', 1, 7n, [SUSDS, 7n, 1n]);
    expect(reading.scaled).toBeNull();
    expect(reading.note).toBe('counts units of the vault asset');
  });
});

describe('comparePauDispatch', () => {
  const wire: PauWire = findPauWire(groveTable, '0x140aad6a')!;

  it('reports no mismatch when the chain agrees', () => {
    expect(
      comparePauDispatch(wire, {
        facet: wire.facet,
        delegateSelector: wire.delegateSelector,
      })
    ).toBeNull();
  });

  it('ignores case differences in the chain answer', () => {
    expect(
      comparePauDispatch(wire, {
        facet: wire.facet.toLowerCase() as `0x${string}`,
        delegateSelector: wire.delegateSelector.toUpperCase().replace('0X', '0x') as Hex,
      })
    ).toBeNull();
  });

  it('reports a changed facet', () => {
    const mismatch = comparePauDispatch(wire, {
      facet: '0x1111111111111111111111111111111111111111',
      delegateSelector: wire.delegateSelector,
    })!;
    expect(mismatch.kind).toBe('facet');
    expect(mismatch.frozenFacet).toBe(UNISWAP_V3_FACET);
    expect(mismatch.onChainFacet).toBe('0x1111111111111111111111111111111111111111');
  });

  it('reports a changed delegate selector', () => {
    const mismatch = comparePauDispatch(wire, {
      facet: wire.facet,
      delegateSelector: '0xdeadbeef',
    })!;
    expect(mismatch.kind).toBe('delegate-selector');
    expect(mismatch.frozenDelegateSelector).toBe('0x73d76dbe');
    expect(mismatch.onChainDelegateSelector).toBe('0xdeadbeef');
  });

  it('reports both when both changed', () => {
    const mismatch = comparePauDispatch(wire, {
      facet: '0x1111111111111111111111111111111111111111',
      delegateSelector: '0xdeadbeef',
    })!;
    expect(mismatch.kind).toBe('facet-and-delegate-selector');
  });

  it('reports a selector that is no longer wired', () => {
    const mismatch = comparePauDispatch(wire, {
      facet: '0x0000000000000000000000000000000000000000',
      delegateSelector: '0x00000000',
    })!;
    expect(mismatch.kind).toBe('not-wired');
    expect(mismatch.onChainFacet).toBeNull();
    expect(pauDispatchMismatchRows(mismatch)).toEqual([
      { label: 'Call selector', value: '0x140aad6a' },
      { label: 'Expected facet', value: UNISWAP_V3_FACET },
      { label: 'Expected delegate selector', value: '0x73d76dbe' },
      { label: 'Expected function', value: mismatch.frozenSignature },
      { label: 'On-chain facet', value: 'None. The Controller does not wire this selector.' },
      { label: 'On-chain delegate selector', value: 'None' },
    ]);
  });

  it('puts each fact of a mismatch in its own row, every value in full', () => {
    const mismatch = comparePauDispatch(wire, {
      facet: '0x1111111111111111111111111111111111111111',
      delegateSelector: '0xdeadbeef',
    })!;
    const rows = pauDispatchMismatchRows(mismatch);
    expect(rows.map(row => row.label)).toEqual([
      'Call selector',
      'Expected facet',
      'Expected delegate selector',
      'Expected function',
      'On-chain facet',
      'On-chain delegate selector',
    ]);
    expect(rows[1]!.value).toBe(UNISWAP_V3_FACET);
    expect(rows[4]!.value).toBe('0x1111111111111111111111111111111111111111');
    expect(rows[5]!.value).toBe('0xdeadbeef');
    expect(rows.map(row => row.value).join(' ')).not.toContain('…');
  });
});

describe('describeCctpDomain', () => {
  it('names a domain on Circle\'s list', () => {
    expect(describeCctpDomain(6)).toEqual({
      phrase: 'Base (CCTP domain 6)',
      row: '6 (Base)',
      short: 'Base',
    });
    expect(describeCctpDomain(0).phrase).toBe('Ethereum (CCTP domain 0)');
    expect(describeCctpDomain(37).row).toBe('37 (X Layer)');
  });

  it('states the number alone for a domain not on the list', () => {
    expect(describeCctpDomain(99)).toEqual({
      phrase: 'CCTP domain 99',
      row: '99',
      short: 'CCTP domain 99',
    });
    // Noble is CCTP V1 only. CCTPFacet uses CCTP V2.
    expect(describeCctpDomain(4).row).toBe('4');
  });
});

describe('describeCctpTransfer', () => {
  it('states the recipient read and the fee cap', () => {
    const cctp = describeCctpTransfer('ethereum', [250000000000n, 6, 5n]);
    expect(cctp.recipient).toBe(
      'The call does not carry the recipient. Before signing, read the recipient for Base with ' +
        'getDomainParameters(6) on the PAU Controller.'
    );
    expect(cctp.fees).toBe('At most 5 basis points of the amount. That is at most 125 USDC for this transfer.');
  });

  it('names an unknown domain by number', () => {
    expect(describeCctpTransfer('ethereum', [1n, 99, 0n]).recipient).toBe(
      'The call does not carry the recipient. Before signing, read the recipient for CCTP domain 99 ' +
        'with getDomainParameters(99) on the PAU Controller.'
    );
  });
});

describe('describePsmUsdsSpent', () => {
  it('states the USDS spent as usdcAmount * 1e12', () => {
    expect(describePsmUsdsSpent('ethereum', 5000000n)).toBe('5 USDS');
    expect(describePsmUsdsSpent('ethereum', 1000000000000n)).toBe('1,000,000 USDS');
    expect(describePsmUsdsSpent('ethereum', 1n)).toBe('0.000001 USDS');
  });
});

describe('pauFrozenTableCaveat', () => {
  it('states the table date as D Mon YYYY', () => {
    const note = pauFrozenTableCaveat('2026-12-16');
    expect(note).toBe('Function names are from the PAU routing table as of 16 Dec 2026.');
    expect(isPauFrozenTableCaveat(note)).toBe(true);
  });

  it('writes each table date in the same format', () => {
    expect(pauFrozenTableCaveat('2026-10-06')).toBe('Function names are from the PAU routing table as of 6 Oct 2026.');
    expect(formatPauTableDate('2027-01-31')).toBe('31 Jan 2027');
    for (const table of PAU_DISPATCH_TABLES) {
      expect(pauFrozenTableCaveat(table.frozenAtDate)).toMatch(
        /^Function names are from the PAU routing table as of \d{1,2} [A-Z][a-z]{2} \d{4}\.$/
      );
    }
  });

  it('is not a finding', () => {
    const node: DecodedFunction = {
      name: 'batchCall',
      signature: 'batchCall(address[],bytes[],uint256[])',
      parameters: [],
      warnings: [pauFrozenTableCaveat('2026-12-16')],
      riskLevel: 'medium',
    };
    expect(hasOwnFinding(node)).toBe(false);
    expect(treeFindings({ main: node })).toEqual({ high: [], medium: [] });
  });
});
