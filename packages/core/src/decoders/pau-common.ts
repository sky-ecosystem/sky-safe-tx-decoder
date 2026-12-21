/**
 * Types and helpers shared by the Sky PAU (Parallelized Allocation Unit)
 * decoder.
 *
 * PAU replaces the ALMProxy / Controller / RateLimits trio with a diamond-style
 * system. The Controller holds no integration logic. Its `fallback` reads
 * `dispatches[msg.sig]` and delegatecalls a facet with the incoming 4-byte
 * selector REPLACED by a stored delegate selector:
 *
 * ```solidity
 * fallback() external payable {
 *     Dispatch storage dispatch = _getControllerStorage().dispatches[msg.sig];
 *     address facet = dispatch.facet;
 *     require(facet != address(0), CallSelectorNotWired(msg.sig));
 *     facet.delegatecall(abi.encodePacked(dispatch.delegateSelector, msg.data[4:]));
 * }
 * ```
 *
 * Two consequences drive everything in this module:
 *
 * 1. **The call selector is in no ABI.** It is chosen when an integration is
 *    wired and stored as on-chain state. It cannot be derived from the
 *    Controller's source, a facet's source, or a 4-byte database. The mapping
 *    is per-Controller: eight Controllers exist and each carries its own.
 * 2. **The argument bytes pass through unchanged.** `msg.data[4:]` is forwarded
 *    verbatim, so the argument types of a call selector are exactly those of
 *    its delegate function. Decoding is exact once the dispatch is known, and
 *    the re-encode check applies normally.
 *
 * This module holds the table shape, the lookup, the comparison the live check
 * runs, and the domain rendering. The table itself is generated — see
 * `pau-dispatch-table.ts` and `scripts/generate-pau-dispatch.mjs`.
 */

import type { AbiFunction, Address, Hex } from 'viem'
import { getAddress } from 'viem'
import { formatUnitsLoose } from '../utils/units.js'
import { getKnownTokenDecimals } from '../utils/token-decimals.js'
import { CONTRACTS_BY_NETWORK } from '../contracts/index.js'

/**
 * One frozen wire: a Controller call selector and everything it dispatches to.
 *
 * `callSelector` is what appears in the calldata a signer is asked to approve.
 * `delegateSelector` is what actually executes. They differ, and both are
 * always rendered in full.
 */
export interface PauWire {
  /** The 4-byte selector the Controller is called with. */
  callSelector: Hex
  /** The facet the Controller delegatecalls. */
  facet: Address
  /** Contract name of the facet, from its Sourcify verification. */
  facetName: string | null
  /** The 4-byte selector the facet is delegatecalled with. */
  delegateSelector: Hex
  /** Canonical signature of the facet function, e.g. `setMaxSlippage(address,uint256)`. */
  signature: string
  stateMutability: string
  /** The integration this wire belongs to, as stored on the Controller. */
  integrationId: Hex
  /** ASCII rendering of `integrationId`, or null when it is not printable ASCII. */
  integrationLabel: string | null
  /** The facet function's ABI fragment, used to decode the forwarded arguments. */
  abi: AbiFunction
}

/** Every wire frozen for one Controller, and when it was read. */
export interface PauControllerTable {
  controller: Address
  /** Display copy. Never a substitute for the address. */
  label: string
  network: string
  chainId: number
  /** Block the dispatch map was read at. */
  frozenAtBlock: number
  /** ISO date the dispatch map was read, e.g. `2026-08-20`. */
  frozenAtDate: string
  wires: readonly PauWire[]
}

/** A dispatch as the Controller reports it, from `getDispatch`/`getDispatches`. */
export interface PauDispatch {
  facet: Address
  delegateSelector: Hex
}

/**
 * One frozen entry that no longer matches the chain.
 *
 * A mismatch is not a decoding failure. The frozen entry would still decode the
 * arguments and still round-trip, under the name of a function that is no
 * longer what executes. That is why a mismatch refuses to decode rather than
 * decoding with a caveat.
 */
export interface PauDispatchMismatch {
  callSelector: Hex
  /** What the frozen table says. */
  frozenFacet: Address
  frozenDelegateSelector: Hex
  frozenSignature: string
  /** What the chain says. `null` when the selector is no longer wired at all. */
  onChainFacet: Address | null
  onChainDelegateSelector: Hex | null
  kind: 'facet' | 'delegate-selector' | 'facet-and-delegate-selector' | 'not-wired'
}

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

/** Find the frozen table for a Controller address. Case-insensitive. */
export function findPauControllerTable(
  tables: readonly PauControllerTable[],
  controller: string
): PauControllerTable | undefined {
  const wanted = controller.trim().toLowerCase()
  return tables.find(table => table.controller.toLowerCase() === wanted)
}

/** Find the frozen wire for a call selector. Case-insensitive. */
export function findPauWire(
  table: PauControllerTable,
  callSelector: string
): PauWire | undefined {
  const wanted = callSelector.trim().toLowerCase()
  return table.wires.find(wire => wire.callSelector.toLowerCase() === wanted)
}

/**
 * Compare a frozen wire against what the Controller reports now.
 *
 * Returns null when they agree. A facet of `address(0)` means the Controller
 * has no dispatch for the selector, which `fallback` rejects with
 * `CallSelectorNotWired`.
 */
export function comparePauDispatch(
  wire: PauWire,
  onChain: PauDispatch
): PauDispatchMismatch | null {
  const notWired = onChain.facet.toLowerCase() === ZERO_ADDRESS
  const facetDiffers = onChain.facet.toLowerCase() !== wire.facet.toLowerCase()
  const delegateDiffers =
    onChain.delegateSelector.toLowerCase() !== wire.delegateSelector.toLowerCase()

  if (!notWired && !facetDiffers && !delegateDiffers) return null

  return {
    callSelector: wire.callSelector,
    frozenFacet: wire.facet,
    frozenDelegateSelector: wire.delegateSelector,
    frozenSignature: wire.signature,
    onChainFacet: notWired ? null : onChain.facet,
    onChainDelegateSelector: notWired ? null : onChain.delegateSelector,
    kind: notWired
      ? 'not-wired'
      : facetDiffers && delegateDiffers
        ? 'facet-and-delegate-selector'
        : facetDiffers
          ? 'facet'
          : 'delegate-selector',
  }
}

/**
 * Human-readable sentence for one mismatch, with both values in full.
 *
 * Used by the decoder and by the UI banner, so the wording is identical
 * wherever a signer meets it.
 */
export function describePauDispatchMismatch(mismatch: PauDispatchMismatch): string {
  if (mismatch.kind === 'not-wired') {
    return (
      `Call selector ${mismatch.callSelector} is not wired on this Controller. The frozen ` +
      `table maps it to ${mismatch.frozenSignature} on facet ${mismatch.frozenFacet} through ` +
      `delegate selector ${mismatch.frozenDelegateSelector}. The Controller reverts this call ` +
      `with CallSelectorNotWired.`
    )
  }
  return (
    `Call selector ${mismatch.callSelector} does not match the frozen table. Frozen: facet ` +
    `${mismatch.frozenFacet}, delegate selector ${mismatch.frozenDelegateSelector}, function ` +
    `${mismatch.frozenSignature}. On chain: facet ${mismatch.onChainFacet}, delegate selector ` +
    `${mismatch.onChainDelegateSelector}.`
  )
}

// --- The frozen-table caveat ------------------------------------------------

/**
 * Opening words of the caveat a decoding carries: the date of the frozen
 * dispatch table that names its functions.
 *
 * Exported so a surface that runs the live check can recognise the exact
 * warning and drop it from a card that the check covers. The web UI does. The
 * CLI keeps the caveat, because it makes no network calls.
 */
export const PAU_FROZEN_TABLE_CAVEAT_PREFIX = 'Function names are from the PAU routing table as of '

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A frozen table date, `YYYY-MM-DD`, as `D Mon YYYY`. Any other input is returned unchanged. */
export function formatPauTableDate(frozenAtDate: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(frozenAtDate)
  const month = match ? MONTHS[Number(match[2]) - 1] : undefined
  if (!match || !month) return frozenAtDate
  return `${Number(match[3])} ${month} ${match[1]}`
}

/** The caveat for one frozen table, with its date. */
export function pauFrozenTableCaveat(frozenAtDate: string): string {
  return `${PAU_FROZEN_TABLE_CAVEAT_PREFIX}${formatPauTableDate(frozenAtDate)}.`
}

/** True for a warning produced by {@link pauFrozenTableCaveat}. */
export function isPauFrozenTableCaveat(warning: string): boolean {
  return warning.includes(PAU_FROZEN_TABLE_CAVEAT_PREFIX)
}

// --- Domain rendering -------------------------------------------------------

const WAD = 10n ** 18n

/**
 * Render a WAD-scaled fraction as a percentage, exactly. 1e18 is 100%, so one
 * percent is 1e16 and the value has at most 16 decimal places. Trailing zeros
 * are trimmed and nothing is rounded: `999000000000000000` renders as `99.9`
 * and `999999999999999999` as `99.9999999999999999`.
 */
function wadPercent(value: bigint): string {
  const unit = 10n ** 16n
  const whole = value / unit
  const fraction = (value % unit).toString().padStart(16, '0').replace(/0+$/, '')
  return fraction.length > 0 ? `${whole}.${fraction}` : whole.toString()
}

/** How `setMaxSlippage` reads, and whether it needs a warning. */
export interface MaxSlippageReading {
  /** The full raw integer, always. */
  value: string
  /**
   * What the value means, in the facet's own (inverted) convention. Full
   * sentences. Empty for 0, where the title and the warning state the meaning.
   */
  meaning: string
  /** The row text: the value, then its meaning when there is one. */
  row: string
  /** The setting in a few words, for a title. For example "a 0.1% tolerance". */
  short: string
  /** Set where the ordinary reading of the number is wrong. */
  warning?: string
}

/**
 * Facet functions whose `uint256` argument is a max-slippage value, keyed by
 * `<facet contract name>.<canonical signature>`.
 *
 * Both entries were read in the facet source verified on Sourcify. Both compute
 * `expected * maxSlippage / 1e18` as the MINIMUM acceptable result and both
 * require a non-zero value.
 */
export const PAU_MAX_SLIPPAGE_FUNCTIONS = new Set([
  'UniswapV3Facet.setMaxSlippage(address,uint256)',
  'AaveFacet.setMaxSlippage(address,uint256)',
])

/**
 * The Controller operations that revert while the max slippage is 0, by
 * facet function. Each reverts with `max-slippage-not-set`:
 *
 * - AaveFacet.sol lines 100-102: `deposit` requires the stored value to be
 *   non-zero. `withdraw` does not read it.
 * - UniswapV3Facet.sol lines 364 and 668: `addLiquidity` requires it through
 *   `_validateAddLiquidityParameters`. Lines 438 and 897: `removeLiquidity`
 *   requires it through `_validateRemoveLiquidityParams`. `swap` does not
 *   read it.
 */
export const PAU_MAX_SLIPPAGE_ZERO_REVERTS: Record<string, string> = {
  'UniswapV3Facet.setMaxSlippage(address,uint256)': 'addLiquidity and removeLiquidity',
  'AaveFacet.setMaxSlippage(address,uint256)': 'deposits',
}

/**
 * Read a PAU max-slippage value.
 *
 * The value is INVERTED relative to the usual convention. It is not how much
 * deviation is allowed. It is how close to expected the result must be, scaled
 * to 1e18. The facet source computes
 * `minAmountThreshold = expected * maxSlippage / 1e18` and requires the result
 * to reach it.
 *
 * Both readings of the number fail dangerously, in opposite directions. A
 * signer applying the usual convention reads `999000000000000000` as "99.9%
 * slippage allowed" and waves through a value that is in fact strict, and reads
 * `0` as maximum safety when it is the unconfigured state.
 *
 * `0` is rejected by the facet: `UniswapV3Facet` and `AaveFacet` both
 * `require(maxSlippage != 0, ".../max-slippage-not-set")` before using it.
 * `reverts` names the operations that revert with 0, from
 * {@link PAU_MAX_SLIPPAGE_ZERO_REVERTS}.
 */
export function describeMaxSlippage(value: bigint, reverts: string): MaxSlippageReading {
  const reading = (
    meaning: string,
    short: string,
    warning?: string
  ): MaxSlippageReading => ({
    value: value.toString(),
    meaning,
    row: meaning ? `${value.toString()}. ${meaning}` : value.toString(),
    short,
    ...(warning ? { warning } : {}),
  })

  if (value === 0n) {
    return reading(
      '',
      '0, the unset state',
      `⚠️ With max slippage 0, ${reverts} through the Controller revert.`
    )
  }

  if (value === WAD) {
    return reading(
      'The result must equal the expected amount exactly. The setting does not allow slippage.',
      'an exact match of the expected amount'
    )
  }

  if (value > WAD) {
    return {
      ...reading(
        `The result must be at least ${wadPercent(value)}% of the expected amount.`,
        `${wadPercent(value)}% of the expected amount`
      ),
      warning:
        // AaveFacet.sol line 123 and UniswapV3Facet.sol lines 960-965 compare
        // the result with amount * maxSlippage / 1e18. Above 1e18 that bound
        // is above the amount, so an operation reverts unless it returns more.
        '⚠️ A max slippage above 1e18 requires more than the expected amount. Operations that ' +
        'read it can revert.',
    }
  }

  return reading(
    `The result must be at least ${wadPercent(value)}% of the expected amount. ` +
      `The tolerance is ${wadPercent(WAD - value)}%.`,
    `a ${wadPercent(WAD - value)}% tolerance`
  )
}

/**
 * Where a facet function's amount parameter gets its decimals.
 *
 * `token` pins a token address recorded here; `operand` says the amount is
 * denominated in a token named by another parameter of the same call.
 */
type PauDenomination =
  | { kind: 'token'; address: Address; symbol: string }
  | { kind: 'operand'; paramIndex: number; note: string }

/**
 * Amount parameters whose denomination the facet source pins.
 *
 * Keyed by `<facet contract name>.<canonical signature>`. The facet name is
 * part of the key because facet function names collide across facets: three
 * facets in the frozen tables declare `deposit`, four declare `withdraw`, and
 * two declare `transfer`.
 * A denomination is only valid for the facet whose source was read.
 *
 * Recorded only where the facet source names the unit. Every other numeric
 * parameter renders as a raw integer with the scale stated as undetermined —
 * the rule documented in `packages/core/src/utils/token-decimals.ts`.
 *
 * Deliberately absent:
 *
 * - **UniswapV3Facet liquidity amounts and `swap` `minAmountOut`.**
 *   `addLiquidity` and `removeLiquidity` denominate `amount0` / `amount1` in
 *   the pool's own tokens, and `minAmountOut` counts the token received. Those
 *   tokens are a property of the pool contract and are not in the calldata.
 *   `swap` `amountIn` IS here: it counts units of `tokenIn`, parameter 1.
 * - **Every AaveFacet amount.** They count units of the underlying token of
 *   the aToken named in the call (IAaveFacet.sol lines 44 and 58, AaveFacet.sol
 *   lines 106-118 and 141-148). The facet reads the underlying token as
 *   aToken.UNDERLYING_ASSET_ADDRESS() at execution. It is not in the calldata.
 * - **`BasinFacet.deposit` `minSharesOut`.** Basin shares, whose decimals are a
 *   property of the Basin contract. This is the same split `PAS.md` records for
 *   `LIMIT_BASIN_DEPOSIT`.
 * - **`BasinFacet.withdraw` `minConversionRate`.** A rate, not an amount.
 * - **Every ERC4626Facet asset amount.** The asset is `token.asset()`, read on
 *   chain at execution and absent from the calldata. The share amounts ARE
 *   here: they count units of the vault named in parameter 0.
 */
const PAU_AMOUNT_DENOMINATION: Record<string, Record<number, PauDenomination>> = {
  // USDSFacet.mint(uint256 usdsAmount) / burn(uint256 usdsAmount). The token is
  // USDSFacet.usds(), read through the Grove Controller's wired `usds()` call
  // selector 0x3ca47c53 on 2026-08-20.
  'USDSFacet.mint(uint256)': {
    0: { kind: 'token', address: '0xdC035D45d973E3EC169d2276DDab16f1e407384F', symbol: 'USDS' },
  },
  'USDSFacet.burn(uint256)': {
    0: { kind: 'token', address: '0xdC035D45d973E3EC169d2276DDab16f1e407384F', symbol: 'USDS' },
  },
  // PSMFacet.swapUSDCToUSDS(uint256 usdcAmount) / swapUSDSToUSDC(uint256
  // usdcAmount). Both parameters are the USDC leg, which is why the matching PAS
  // keys LIMIT_USDC_TO_USDS and LIMIT_USDS_TO_USDC both carry 6 decimals. The
  // token is PSMFacet.usdc(), read through the Grove Controller's wired `usdc()`
  // call selector 0xca222cae on 2026-08-20.
  'PSMFacet.swapUSDCToUSDS(uint256)': {
    0: { kind: 'token', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC' },
  },
  'PSMFacet.swapUSDSToUSDC(uint256)': {
    0: { kind: 'token', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC' },
  },
  // BasinFacet.deposit(address basin, address asset, uint256 amount, uint256
  // minSharesOut) and withdraw(address basin, address asset, uint256 maxAmount,
  // uint256 minConversionRate). Both count units of `asset`, which is parameter
  // 1 — NOT parameter 0, which is the Basin.
  'BasinFacet.deposit(address,address,uint256,uint256)': {
    2: { kind: 'operand', paramIndex: 1, note: 'denominated in the asset named by parameter 1' },
  },
  'BasinFacet.withdraw(address,address,uint256,uint256)': {
    2: { kind: 'operand', paramIndex: 1, note: 'denominated in the asset named by parameter 1' },
  },
  // ERC4626Facet share amounts. Parameter 0, `token`, is the ERC-4626 vault, and
  // the facet measures shares as the change in IERC20Like(token).balanceOf(proxy)
  // (ERC4626Facet.sol lines 111-118, 143-155). A share amount therefore counts
  // units of the vault's own ERC-20 token. Asset amounts are NOT here: see
  // PAU_UNSCALED_AMOUNT.
  //
  // deposit(address token, uint256 amount, uint256 minSharesOut)
  'ERC4626Facet.deposit(address,uint256,uint256)': {
    2: { kind: 'operand', paramIndex: 0, note: 'denominated in the shares of the vault named by parameter 0' },
  },
  // withdraw(address token, uint256 amount, uint256 maxSharesIn)
  'ERC4626Facet.withdraw(address,uint256,uint256)': {
    2: { kind: 'operand', paramIndex: 0, note: 'denominated in the shares of the vault named by parameter 0' },
  },
  // redeem(address token, uint256 shares, uint256 minAssetsOut)
  'ERC4626Facet.redeem(address,uint256,uint256)': {
    1: { kind: 'operand', paramIndex: 0, note: 'denominated in the shares of the vault named by parameter 0' },
  },
  // setMaxExchangeRate(address token, uint256 shares, uint256 maxExpectedAssets)
  'ERC4626Facet.setMaxExchangeRate(address,uint256,uint256)': {
    1: { kind: 'operand', paramIndex: 0, note: 'denominated in the shares of the vault named by parameter 0' },
  },
  // TransferAssetFacet.transfer(address asset, address destination, uint256
  // amount). The facet calls IERC20Like(asset).transfer(destination, amount)
  // from the proxy (TransferAssetFacet.sol lines 44-47), and the interface
  // states the amount in the asset's native decimals (ITransferAssetFacet.sol
  // line 33).
  'TransferAssetFacet.transfer(address,address,uint256)': {
    2: { kind: 'operand', paramIndex: 0, note: 'denominated in the asset named by parameter 0' },
  },
  // UniswapV3Facet.swap(address pool, address tokenIn, uint256 amountIn,
  // uint256 minAmountOut, uint24 tickDelta). The facet approves and spends
  // amountIn of tokenIn from the proxy (UniswapV3Facet.sol lines 322-338).
  'UniswapV3Facet.swap(address,address,uint256,uint256,uint24)': {
    2: { kind: 'operand', paramIndex: 1, note: 'denominated in tokenIn, the token named by parameter 1' },
  },
  // CCTPFacet.transfer(uint256 amount, uint32 destinationDomain, uint64
  // feeCapRate). The facet burns its immutable `usdc` (CCTPFacet.sol lines 89,
  // 158 and 232-246), and the interface states 6-decimal precision
  // (ICCTPFacet.sol line 77). The token is CCTPFacet.usdc(), read through the
  // second Controller's wired `usdc()` call selector 0x3520c914 on 2026-12-16.
  'CCTPFacet.transfer(uint256,uint32,uint64)': {
    0: { kind: 'token', address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC' },
  },
}

/**
 * Numeric parameters that ARE token amounts but that this build cannot scale.
 *
 * Kept separate from the denominated table so the "scale is undetermined"
 * caveat lands only where a scale would have meant something. A `deadline` is a
 * unix timestamp and a `tokenId` is a position identifier; telling a signer
 * their denomination is undetermined is noise, and slightly wrong.
 *
 * Positional, never by parameter name — the position is fixed by the facet
 * source, and a name comes from an ABI.
 */
const PAU_UNSCALED_AMOUNT: Record<string, Record<number, string>> = {
  // swap(address pool, address tokenIn, uint256 amountIn, uint256 minAmountOut, uint24 tickDelta)
  'UniswapV3Facet.swap(address,address,uint256,uint256,uint24)': {
    3: 'counts units of the token received',
  },
  // removeLiquidity(address pool, uint256 tokenId, uint128 liquidity, TokenAmounts min, uint256 deadline)
  'UniswapV3Facet.removeLiquidity(address,uint256,uint128,(uint256,uint256),uint256)': {
    2: 'counts Uniswap v3 liquidity units, not tokens',
  },
  // deposit(address basin, address asset, uint256 amount, uint256 minSharesOut)
  'BasinFacet.deposit(address,address,uint256,uint256)': {
    3: 'counts Basin shares, not tokens',
  },
  // AaveFacet.deposit(address aToken, uint256 amount) / withdraw(address aToken, uint256 amount).
  // The amount is the underlying token supplied or withdrawn, not aTokens.
  'AaveFacet.deposit(address,uint256)': {
    1: 'counts units of the underlying token of the aToken',
  },
  'AaveFacet.withdraw(address,uint256)': {
    1: 'counts units of the underlying token of the aToken',
  },
  // ERC4626Facet asset amounts. The asset is IERC4626Like(token).asset(), read
  // on chain at execution (ERC4626Facet.sol lines 104, 140, 172). It is not in
  // the calldata, so no registry lookup can name its decimals.
  'ERC4626Facet.deposit(address,uint256,uint256)': {
    1: 'counts units of the vault asset',
  },
  'ERC4626Facet.withdraw(address,uint256,uint256)': {
    1: 'counts units of the vault asset',
  },
  'ERC4626Facet.redeem(address,uint256,uint256)': {
    2: 'counts units of the vault asset',
  },
  'ERC4626Facet.setMaxExchangeRate(address,uint256,uint256)': {
    2: 'counts units of the vault asset',
  },
  // NFATPrimeFacet amounts. Each counts units of the facility's gem token,
  // which the facet reads as IFacilityLike(facility).gem() at execution
  // (NFATPrimeFacet.sol lines 58, 85, 108; INFATPrimeFacet.sol lines 50, 58,
  // 67). The gem is not in the calldata. `collect` parameter 1 is a tokenId,
  // not an amount.
  'NFATPrimeFacet.subscribe(address,uint256,bytes)': {
    1: 'counts units of the facility gem token',
  },
  'NFATPrimeFacet.withdraw(address,uint256)': {
    1: 'counts units of the facility gem token',
  },
  'NFATPrimeFacet.collect(address,uint256,uint256)': {
    2: 'counts units of the facility gem token',
  },
}

/** How one decoded numeric parameter reads. */
export interface PauAmountReading {
  /**
   * The scaled rendering, or null when this build applies no scale. The raw
   * integer is always present in it when it is not null.
   */
  scaled: string | null
  /**
   * The scaled amount with its symbol and without the raw integer, for a
   * sentence. For example "250,000 USDC". Null exactly when `scaled` is null.
   */
  readable: string | null
  /**
   * Why no scale is applied, as a bare clause naming what the value counts.
   * Null where the parameter is not a token amount at all — a `deadline` is a
   * unix timestamp and a `tokenId` is a position identifier, and telling a
   * signer their scale is undetermined is noise.
   */
  note: string | null
}

/**
 * Read one decoded facet-call numeric parameter.
 *
 * A scaled view is produced only where the denomination is source-backed AND
 * the token is in this repository's contract registry with hardcoded decimals.
 * Decimals are never read from the chain.
 *
 * `scaled: null` means the caller emits the bare integer, which keeps the UI's
 * decimals picker live.
 */
export function readPauAmount(
  network: string,
  facetName: string | null,
  signature: string,
  paramIndex: number,
  value: bigint,
  args: readonly unknown[]
): PauAmountReading {
  const key = `${facetName}.${signature}`
  const denomination = PAU_AMOUNT_DENOMINATION[key]?.[paramIndex]

  if (!denomination) {
    const unscaled = PAU_UNSCALED_AMOUNT[key]?.[paramIndex]
    return {
      scaled: null,
      readable: null,
      note: unscaled ?? null,
    }
  }

  if (denomination.kind === 'token') {
    const decimals = getKnownTokenDecimals(network, denomination.address)
    if (decimals === null) {
      return {
        scaled: null,
        readable: null,
        note: `counts ${denomination.symbol}`,
      }
    }
    const readable = `${formatUnitsLoose(value, decimals, { group: true })} ${denomination.symbol}`
    return {
      scaled: `${value.toString()} = ${readable}`,
      readable,
      note: null,
    }
  }

  const operand = args[denomination.paramIndex]
  if (typeof operand !== 'string') {
    return {
      scaled: null,
      readable: null,
      note: `is ${denomination.note}`,
    }
  }

  const decimals = getKnownTokenDecimals(network, operand)
  if (decimals === null) {
    return {
      scaled: null,
      readable: null,
      note: `is ${denomination.note} (${operand})`,
    }
  }

  // The symbol is safe to show alone: it is looked up from the operand, so a
  // lookalike address not in the registry yields no scaled line at all. The
  // operand itself renders in full as its own parameter, matching PAS.
  const label = knownTokenLabel(network, operand)
  const readable = `${formatUnitsLoose(value, decimals, { group: true })} ${label ?? `units of ${operand}`}`
  return {
    scaled: `${value.toString()} = ${readable}`,
    readable,
    note: null,
  }
}

/** Registry label for a token address, or null. The address is always shown too. */
function knownTokenLabel(network: string, address: string): string | null {
  const wanted = address.trim().toLowerCase()
  const contracts = CONTRACTS_BY_NETWORK[network] ?? []
  for (const contract of contracts) {
    if (contract.address.toLowerCase() === wanted) return contract.label
  }
  return null
}

// --- ERC-4626 max exchange rate ---------------------------------------------

/** `ERC4626Facet.EXCHANGE_RATE_PRECISION`, ERC4626Facet.sol line 66. */
export const PAU_EXCHANGE_RATE_PRECISION = 10n ** 36n

/**
 * Facet functions whose arguments `(token, shares, maxExpectedAssets)` set a max
 * exchange rate, keyed by `<facet contract name>.<canonical signature>`.
 */
export const PAU_MAX_EXCHANGE_RATE_FUNCTIONS = new Set([
  'ERC4626Facet.setMaxExchangeRate(address,uint256,uint256)',
])

/** What `setMaxExchangeRate` stores, and whether it needs a warning. */
export interface MaxExchangeRateReading {
  /** Sentences stating the stored value in full, or that the call reverts. */
  stored: string
  /** The stored rate, when the call stores a non-zero rate. */
  rate?: bigint
  /** Set where the call reverts or where the ordinary reading is wrong. */
  warning?: string
}

/**
 * Read a `setMaxExchangeRate(token, shares, maxExpectedAssets)` call.
 *
 * The facet does not store the two arguments. It stores one rate,
 * `EXCHANGE_RATE_PRECISION * maxExpectedAssets / shares`, rounded down
 * (ERC4626Facet.sol lines 84-86 and 217-225). `deposit` then requires
 * `1e36 * assetsPaid / sharesReceived` to be at most that rate (lines 120-123).
 *
 * The rate counts raw asset units per raw share unit. It equals 1e36 at parity
 * only when the vault and its asset have the same decimals.
 *
 * `maxExpectedAssets` 0 stores 0, which is also the value before any call
 * (IERC4626Facet.sol line 120). That does NOT remove the cap: any deposit whose
 * computed rate is above 0 reverts. `shares` 0 with a non-zero
 * `maxExpectedAssets` reverts with `ERC4626Facet/zero-shares`.
 */
export function describeMaxExchangeRate(
  shares: bigint,
  maxExpectedAssets: bigint
): MaxExchangeRateReading {
  if (maxExpectedAssets === 0n) {
    return {
      stored: 'The call stores a max exchange rate of 0. That is the same value as never set.',
      warning:
        '⚠️ A max exchange rate of 0 does not remove the cap. It blocks deposits into this ' +
        'vault. A deposit with a computed rate above 0 reverts.',
    }
  }

  if (shares === 0n) {
    return {
      stored: 'The call reverts. It does not store a rate.',
      warning:
        '⚠️ shares is 0 and maxExpectedAssets is not 0. The call reverts with ' +
        'ERC4626Facet/zero-shares.',
    }
  }

  const rate = (PAU_EXCHANGE_RATE_PRECISION * maxExpectedAssets) / shares
  return {
    stored:
      `The call stores a max exchange rate of 1e36 * ${maxExpectedAssets.toString()} / ` +
      `${shares.toString()} = ${rate.toString()}, rounded down. The rate counts raw asset ` +
      `units per raw share unit.`,
    rate,
  }
}

// --- CCTP -------------------------------------------------------------------

/** `CCTPFacet._ONE_HUNDRED_PERCENT`, CCTPFacet.sol line 70. */
const CCTP_ONE_HUNDRED_PERCENT = 10_000n

/** CCTPFacet.usdc(), read through call selector 0x3520c914 on 2026-12-16. */
const CCTP_USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

/** The CCTP transfer function, keyed by `<facet contract name>.<canonical signature>`. */
export const PAU_CCTP_TRANSFER_FUNCTION = 'CCTPFacet.transfer(uint256,uint32,uint64)'

/** The view a signer reads to see the mint recipient of a domain. */
export const PAU_CCTP_DOMAIN_PARAMETERS_SIGNATURE = 'getDomainParameters(uint32)'

/**
 * Chain names of the CCTP domain identifiers, from Circle's official list:
 * https://developers.circle.com/cctp/supported-domains, section "Domain
 * identifiers", read on 2026-12-17.
 *
 * Only the domains that table lists. The page lists Noble, domain 4, in a
 * separate "CCTP V1 (Legacy) only" section. CCTPFacet calls the CCTP V2
 * `depositForBurn` with `maxFee` and `minFinalityThreshold` (CCTPFacet.sol
 * lines 16-23), so domain 4 is not here. A domain not here renders as its
 * number alone.
 */
export const CCTP_DOMAIN_NAMES: Readonly<Record<number, string>> = {
  0: 'Ethereum',
  1: 'Avalanche',
  2: 'OP Mainnet',
  3: 'Arbitrum',
  5: 'Solana',
  6: 'Base',
  7: 'Polygon PoS',
  8: 'Sui',
  9: 'Aptos',
  10: 'Unichain',
  11: 'Linea',
  12: 'Codex',
  13: 'Sonic',
  14: 'World Chain',
  15: 'Monad',
  16: 'Sei',
  17: 'BNB Smart Chain',
  18: 'XDC',
  19: 'HyperEVM',
  21: 'Ink',
  22: 'Plume',
  25: 'Starknet',
  26: 'Arc',
  27: 'Stellar',
  28: 'EDGE',
  29: 'Injective',
  30: 'Morph',
  31: 'Pharos',
  32: 'Cronos',
  33: 'Plasma',
  37: 'X Layer',
}

/** How a CCTP domain reads in a title, a row and a sentence. */
export interface CctpDomainReading {
  /** "Base (CCTP domain 6)", or "CCTP domain 99" for a domain not in the list. */
  phrase: string
  /** "6 (Base)", or "99" for a domain not in the list. */
  row: string
  /** "Base", or "CCTP domain 99" for a domain not in the list. */
  short: string
}

/** Name a CCTP domain from {@link CCTP_DOMAIN_NAMES}. */
export function describeCctpDomain(domain: number | bigint): CctpDomainReading {
  const id = domain.toString()
  const name = CCTP_DOMAIN_NAMES[Number(domain)]
  if (name === undefined) {
    return { phrase: `CCTP domain ${id}`, row: id, short: `CCTP domain ${id}` }
  }
  return { phrase: `${name} (CCTP domain ${id})`, row: `${id} (${name})`, short: name }
}

/**
 * The facts a `CCTPFacet.transfer(amount, destinationDomain, feeCapRate)` call
 * fixes beyond its arguments, as short sentences for two rows.
 *
 * The fee cap. The facet splits `amount` into burns of at most the per-message
 * burn limit, and caps each burn's fee at `burn * feeCapRate / 10000`, rounded
 * down (CCTPFacet.sol lines 161-171). The caps of all burns add up to at most
 * `amount * feeCapRate / 10000`, rounded down.
 *
 * The recipient. It is not in the call. The facet reads it from storage, keyed
 * by `destinationDomain` (lines 147-149).
 */
export function describeCctpTransfer(
  network: string,
  args: readonly unknown[]
): { fees: string; recipient: string } {
  const amount = args[0] as bigint
  const destinationDomain = args[1] as number | bigint
  const feeCapRate = args[2] as bigint
  const cap = (amount * feeCapRate) / CCTP_ONE_HUNDRED_PERCENT
  // Readable units only. The raw integer stays in the amount parameter.
  const decimals = getKnownTokenDecimals(network, CCTP_USDC)
  const capText =
    decimals === null
      ? `${cap.toString()} raw units of USDC`
      : `${formatUnitsLoose(cap, decimals, { group: true })} USDC`
  const domain = describeCctpDomain(destinationDomain)
  return {
    fees:
      `At most ${feeCapRate} basis points of the amount. ` +
      `That is at most ${capText} for this transfer.`,
    recipient:
      `The call does not carry the recipient. ` +
      `Before signing, read the recipient for ${domain.short} with ` +
      `getDomainParameters(${destinationDomain}) on the PAU Controller.`,
  }
}

// --- PSM --------------------------------------------------------------------

/** USDS, PSMFacet.usds(), read on the PSMFacet on 2026-12-17. */
const PSM_USDS = '0xdC035D45d973E3EC169d2276DDab16f1e407384F'

/**
 * The PSM `to18ConversionFactor` for USDC: 10 ** (18 - 6).
 *
 * PSMFacet.sol line 190 returns `psm.to18ConversionFactor()`, and `psm` is
 * immutable (line 63): DssLitePsm `0xf6e72Db5454dd049d0788e411b06CfAF16853042`.
 * DssLitePsm.sol line 70 declares `to18ConversionFactor` immutable, and line
 * 184 sets it to `10 ** (18 - gem.decimals())`. The PSMFacet returned 1e12 on
 * 2026-12-17.
 */
const PSM_USDC_TO18_CONVERSION_FACTOR = 10n ** 12n

/**
 * The USDS a `PSMFacet.swapUSDSToUSDC(usdcAmount)` call spends.
 *
 * Exactly `usdcAmount * 1e12` in 18-decimal units. The PSM does not charge a fee:
 *
 * - PSMFacet.sol line 102 computes `usdsAmount = usdcAmount * to18ConversionFactor()`.
 * - Lines 105-113 convert that USDS to DAI through DaiUsds `usdsToDai`, which
 *   burns and mints the same `wad` (DaiUsds.sol lines 78-83).
 * - Line 119 calls `buyGemNoFee`, which calls `_buyGem(usr, gemAmt, 0)`
 *   (DssLitePsm.sol lines 375-377). With a fee rate of 0, `_buyGem` takes
 *   `gemAmt * to18ConversionFactor` DAI (lines 387-395).
 */
export function describePsmUsdsSpent(network: string, usdcAmount: bigint): string {
  const usds = usdcAmount * PSM_USDC_TO18_CONVERSION_FACTOR
  const decimals = getKnownTokenDecimals(network, PSM_USDS)
  return decimals === null
    ? `${usds.toString()} raw units of USDS`
    : `${formatUnitsLoose(usds, decimals, { group: true })} USDS`
}

/**
 * bytes32 parameters that carry an address, keyed by
 * `<facet contract name>.<canonical signature>`, with the name the facet
 * source gives the address.
 *
 * `CCTPFacet.setDomainParameters` stores `recipient` as `mintRecipient`
 * (ICCTPFacet.sol lines 18-22 and 64).
 */
export const PAU_BYTES32_ADDRESS_PARAMS: Record<string, { paramIndex: number; name: string }> = {
  'CCTPFacet.setDomainParameters(uint32,bytes32,uint32,uint32)': { paramIndex: 1, name: 'mintRecipient' },
}

/**
 * The address in the low 20 bytes of a bytes32, checksummed, when the high 12
 * bytes are zero. Null otherwise. No other encoding is read.
 */
export function bytes32LowAddress(value: unknown): Address | null {
  if (typeof value !== 'string' || !/^0x0{24}[0-9a-fA-F]{40}$/.test(value)) return null
  return getAddress(`0x${value.slice(26)}`)
}
