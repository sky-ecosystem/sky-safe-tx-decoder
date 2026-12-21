# Sky PAU decoder reference

Reference for the Sky PAU (Parallelized Allocation Unit) decoder in this directory:
`pau-agent.ts`, the shared `pau-common.ts`, the generated `pau-dispatch-table.ts`, and the
live check in `pau-verify.ts`.

PAU is the successor to `spark-alm-controller`. It replaces the ALMProxy / Controller /
RateLimits trio with a diamond-style system. Source: https://github.com/sky-ecosystem/diamond-pau

PAS is the governance layer that sets the budgets. PAU is the execution layer that spends
them. Grove's `PAU_RATE_LIMITS` `0xE016Ae733A77Ba77E7907aAA749394Fc5e75C0e1` is the same
contract the PAS Configurator's `setRateLimit` calls target.

## Contracts

The decoder is registered for the AdministeredAgent, which is the contract an allocator Safe
calls. Every other address below is reached through it.

| Field | Value |
| --- | --- |
| Decoded contract | PAU AdministeredAgent |
| Address (Grove) | `0xdBD17832df0e57b1732cE1C84c652E820e549BAa` |
| Address (second instance) | `0x1837505D104F7a6D8b7e19452610B0A3D652EF12` |
| Network | Ethereum mainnet |
| Source | `lib/pau-administered-agent/src/AdministeredAgent.sol:AdministeredAgent` |
| Verification | Sourcify, exact match |
| Proxy | No |

Both AdministeredAgents have runtime bytecode with keccak256
`0xb56e803a74ca3a82b1bff9be86f8aeb1b22a90470c607ee76d510d9cc76a15a9`. They are the same
implementation.

### Grove's deployment

Read from `grove-labs/grove-address-registry` at commit
`f2b0ac5bc8346e2ce615900b43bb5144b503c461`, then verified independently. `eth_getCode`
returned bytecode for every address, and each matched on Sourcify.

| Registry name | Address | Sourcify contract |
| --- | --- | --- |
| `PAU_PROXY` | `0x0DcD9298e163dFD3c0B5b00F0d9093C36e40A153` | `src/ALMProxy.sol:ALMProxy` |
| `PAU_CONTROLLER` | `0xbf83F5974B932c7D842254042717D6A2706CE5eE` | `lib/diamond-pau/src/Controller.sol:Controller` |
| `PAU_ACCESS_CONTROLS` | `0x4F6d1704700cd494DD4cd9bF59c0C39DA1Bc9164` | `lib/diamond-pau/src/AccessControls.sol:AccessControls` |
| `PAU_RATE_LIMITS` | `0xE016Ae733A77Ba77E7907aAA749394Fc5e75C0e1` | `src/RateLimits.sol:RateLimits` |
| `PAU_ADMINISTERED_AGENT` | `0xdBD17832df0e57b1732cE1C84c652E820e549BAa` | `lib/pau-administered-agent/src/AdministeredAgent.sol:AdministeredAgent` |
| `PAU_BEACON` | `0x829dC2b7E94B1954F0764E573f2E0d45Afa28199` | `lib/diamond-pau/src/Beacon.sol:Beacon` |
| `PAU_FACTORY` | `0x69A5d548830AC2A4Ba90A44a2C75BDA71f97fc66` | `lib/diamond-pau/src/PAUFactory.sol:PAUFactory` |
| `PAU_BASIN_FACET` | `0xC84825BCD13AEddc372400239499380376a44A39` | `lib/diamond-pau/src/facets/basin/BasinFacet.sol:BasinFacet` |
| `PAU_PSM_FACET` | `0xE4A5dAc768a310cc2316f258901b32E499653064` | `lib/diamond-pau/src/facets/psm/PSMFacet.sol:PSMFacet` |
| `PAU_UNISWAP_V3_FACET` | `0x445D9Dc752F269Be48250f1A180CAC4c61cE4bab` | `lib/diamond-pau/src/facets/uniswap-v3/UniswapV3Facet.sol:UniswapV3Facet` |
| `PAU_USDS_FACET` | `0x1221CC4B85Ab260660aD21C2829e0EB516dffBc7` | `lib/diamond-pau/src/facets/usds/USDSFacet.sol:USDSFacet` |

### The second Controller

| Field | Value |
| --- | --- |
| Controller | `0x24169Afb34fAe4D4356BC54Bd80319131e35ca38` |
| AdministeredAgent | `0x1837505D104F7a6D8b7e19452610B0A3D652EF12` |
| AccessControls | `0x791D2a017532CfAD881c446e6bF93BbC3c0778b2` |
| ALMProxy | `0x6d370e359e9cbd0Fd35Bb38fAF705D84238CB884` |
| RateLimits | `0xE9a78f34fe497e2186f81B8c014cd93B308BC62a` |
| AaveFacet | `0x8CE890A96a193ff2DD4B2eA3C682326F655f6b62` |
| USDSFacet | `0x1221CC4B85Ab260660aD21C2829e0EB516dffBc7` |
| PSMFacet | `0xE4A5dAc768a310cc2316f258901b32E499653064` |
| ERC4626Facet | `0x1dCA18608c89174181153E786778705b4A0E1a06` |
| CCTPFacet | `0xADf62692340e46EF90336f2e75ce3b37f1148873` |
| TransferAssetFacet | `0x4DA7608C331b8f135df5b985018933780eCd089D` |
| NFATPrimeFacet | `0x74d139d6e730F29D62F2Acc6A3b59dF2f2d6D9A8` |

The AdministeredAgent forwards to any target. It reaches this Controller because it holds this Controller's allocator role. Read on 2026-10-16:

- `Controller.accessControls()` returns `0x791D2a017532CfAD881c446e6bF93BbC3c0778b2`.
- `0x1837505D104F7a6D8b7e19452610B0A3D652EF12` is the only member of `ALLOCATOR_ROLE` (`0x68bf109b95a5c15fb2bb99041323c27d15f8675e11bf7420a1cd6ad64c394f46`) on that AccessControls. Its `RoleGranted` log is at block 25383064, transaction `0xff3acce7d732e47730320fa202a8553626fc14286048be4c3c1a5fb173e43640`.
- `DEFAULT_ADMIN_ROLE` has two members: SubProxy `0x24fdcd3bFA5C2553e05B2f9AD0365EBC296278D3` and the PAS Configurator `0xb7E61Df6CAb0A51E9A5dab1A7DD3f942dDe5b929`. The agent is not a member.
- The agent's actor list holds two Safes, both added at block 25383064: `0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26` and `0x29c5A20A49A0D522A3714af97C517a908946b6A8`.
- Safe `0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26` originates the calls. Its multisig history on 2026-10-16 holds 27 transactions, nonces 0 to 26. 26 of them call the agent, and every forwarded call targets `0x24169Afb34fAe4D4356BC54Bd80319131e35ca38`. Nonce 9 is a call to the Safe itself.
- Safe `0x29c5A20A49A0D522A3714af97C517a908946b6A8` holds 2 multisig transactions, nonces 0 and 1. Neither calls the agent.

**Which sub-DAO owns this Controller was not determined.**

## The call path

```
Safe -> MultiSend -> AdministeredAgent.batchCall -> Controller -> facet (delegatecall)
```

The AdministeredAgent holds `ALLOCATOR_ROLE` and forwards each call with a plain `CALL`. The
Controller holds no integration logic. Its `fallback` reads `dispatches[msg.sig]` and
delegatecalls a facet with the incoming 4-byte selector **replaced** by a stored delegate
selector:

```solidity
fallback() external payable {
    Dispatch storage dispatch = _getControllerStorage().dispatches[msg.sig];
    address facet = dispatch.facet;
    require(facet != address(0), CallSelectorNotWired(msg.sig));
    facet.delegatecall(abi.encodePacked(dispatch.delegateSelector, msg.data[4:]));
}
```

Three consequences follow.

1. **The call selector appears in no ABI.** It is chosen when an integration is wired and
   stored as on-chain state. It is not derivable from the Controller's source, a facet's
   source, or a 4-byte database.
2. **The call selector and the facet function selector differ.** Facet function names collide
   across facets — three facets in the frozen tables declare `deposit` — so each wire needs a
   distinct call selector.
3. **The argument bytes pass through unchanged.** `msg.data[4:]` is forwarded verbatim, so the
   argument types of a call selector are exactly those of its delegate function. Decoding is
   exact once the dispatch is known, and the re-encode check applies normally.

The Sourcify fallback cannot decode any PAU allocator call. It fetches the ABI of the call
target, which is the Controller, and the Controller's verified ABI holds 11 functions, all
views or integration management. Grove's Controller has 47 call selectors wired. Zero of them
appear in that ABI. Proxy resolution does not help: this is not an EIP-1967 proxy, and the
`Beacon` here is a Sky config registry that shares the name.

## Supported functions

| Selector | Signature | Decoded |
| --- | --- | --- |
| `0x4e120423` | `batchCall(address[] targets, bytes[] data, uint256[] values)` | yes |
| `0x1b8b921d` | `call(address target, bytes data)` | yes |

`call` decodes as a batch of one. The Controller call renders exactly as a `batchCall` entry does.

`call` was not decoded before. Safe `0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26` uses it in 7 of its 27 transactions: nonces 2, 3 and 4 (AaveFacet) and 22 to 25 (PSMFacet and ERC4626Facet). In those transactions the Safe API decoded the outer `call(address,bytes)` and left the Controller call as opaque `bytes`. That decoding re-encodes exactly, so the tool counted the call as decoded, and the security analysis does not read decodings. The CLI printed "No security risks detected" and the web UI showed no warning.

An unrecognised Controller call through `call` now reaches the same state as in a `batchCall`: a selector the frozen table does not hold, a Controller with no table, or a call with no selector renders as `Not decoded` with `riskLevel: 'high'`. Its warning stays on the call, and the outer call is rated high. A forwarder that no custom decoder covers, such as an AdministeredAgent at an unregistered address, gets the generic "Not decoded" notice for its forwarded calldata (`packages/core/src/utils/forwarded-calls.ts`).

`call` forwards `msg.value` (`AdministeredAgent.sol`: `Address.functionCallWithValue(target, data, msg.value)`). That amount is not in the calldata, so the ETH value detail row names its source instead of a number. The value appears on the transaction line above the decoding.

## The frozen dispatch table

`pau-dispatch-table.ts` maps a Controller call selector to the facet address, the delegate
selector, the facet contract name, the facet function's ABI fragment, and the integration id.
It records the block and date it was read at.

**The file is generated. Hand-editing it is a defect.** A hand-typed selector that is wrong
does not fail to decode.

### Why a frozen copy

The alternative is to read `getDispatch` over RPC for every call. That is correct by
construction, but it makes the decoder asynchronous and network-bound, so the CLI and the
offline build lose PAU decoding entirely. Every other decoder in this repository is
synchronous and pure.

### What a frozen copy costs

A stale entry does not fail to decode. The Controller forwards the argument bytes verbatim, so
a rewired selector keeps the same argument shape, the decoding still round-trips, and the
re-encode check still passes. The signer is shown a confident wrong function name.

Compare the PAS key table, where a stale entry yields an unresolved `bytes32` and an explicit
warning. That degrades usefulness. This would degrade correctness.

Two mechanisms bound the risk. Neither is in the decoder.

- The web UI runs one `eth_call` to `getDispatches` and refuses to present a decoding whose
  entry disagrees with the chain. See **Verification behaviour** below.
- A scheduled workflow diffs the table against the chain daily and opens an issue on any
  difference. See **The monitor** below.

### Rewiring frequency

Measured on 2026-08-20 with archive `eth_getLogs` over the full history of the global Beacon
and every deployed Controller.

The wiring event is `IntegrationSet(bytes32 id, (address facet, (bytes4 callSelector, bytes4
delegateSelector)[] wires))`, topic
`0x5d055c4f05bd18deea319d5a3203b45d847aedd23073a618067b95ddd537c946`. The removal event is
`IntegrationRemoved(bytes32)`, topic
`0x043c2a2fce5883ae183cf4a77a5b7883a31824c8f21570b619972fbe500b79e6`.

| Registry | IntegrationSet | IntegrationRemoved | Distinct call selectors | Selectors wired twice | Selectors remapped |
| --- | --- | --- | --- | --- | --- |
| Beacon `0x829dC2b7E94B1954F0764E573f2E0d45Afa28199` | 25 | 0 | 223 | 0 | 0 |
| Grove Controller `0xbf83F5974B932c7D842254042717D6A2706CE5eE` | 4 | 0 | 47 | 0 | 0 |

Across 29 wiring events covering 270 selectors, no selector has been wired twice, no
integration has been removed, and no call selector has been remapped. Every wiring event to
date is purely additive.

Two qualifications.

- The observation window starts 2026-06-03, so it covers about eleven weeks.
- The mechanism for remapping exists. `Controller.sol` has exactly two dispatch-table
  mutators, `updateIntegrations(bytes32[])` and `removeIntegrations(bytes32[])`. There is no
  version counter. `updateIntegrations` on an existing id deletes the old wires and installs
  the current Beacon config, so a remap is possible. It has not been exercised.

The first wiring after that measurement is also additive. Controller `0x24169Afb34fAe4D4356BC54Bd80319131e35ca38` emitted two `IntegrationSet` events at block 26176894 (2026-10-12), transaction `0x8d5df19c9ba9da856ac5cf7ff7455ba898a077615145b69f2fb0b08ee5be02d4`, sent by `0x39c9fb0257c054609de6ea4f68391f072b860de3` to StarGuardJob `0xb18d211fa69422a9a848b790c5b4a3957f7aa44e`.

| Log index | Integration id | Facet | Wires |
| --- | --- | --- | --- |
| 224 | `0x455243343632365f464143455400000000000000000000000000000000000000` (`ERC4626_FACET`) | `0x1dCA18608c89174181153E786778705b4A0E1a06` | 9 |
| 225 | `0x50534d5f46414345540000000000000000000000000000000000000000000000` (`PSM_FACET`) | `0xE4A5dAc768a310cc2316f258901b32E499653064` | 11 |

No existing call selector changed. The daily monitor reported the 20 new selectors as issue #12, observed at block 26181973. The `PSM_FACET` wires are identical to Grove's: the same 11 call selectors, delegate selectors and facet.

The next two wirings on the same Controller are also additive. Both were located by reading `integrations()` at historical blocks, then `eth_getLogs` on the one block where the result changed.

| Block | Date | Transaction | Sender | To | Log index | Integration id | Facet | Wires |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 26478415 | 2026-11-23 | `0x89917ed58d938688197cae4b9c9d4b2514f0ea2a11059530a8102c6fffcf91d9` | `0x39C9fb0257C054609DE6ea4f68391f072B860de3` | StarGuardJob `0xB18d211fA69422a9A848B790C5B4a3957F7Aa44E` | 471 | `0x434354505f464143455400000000000000000000000000000000000000000000` (`CCTP_FACET`) | `0xADf62692340e46EF90336f2e75ce3b37f1148873` | 10 |
| 26594622 | 2026-12-09 | `0x839f506082287028c4f2c94b679cd4bf963cb5408031470b07bee6f6b59ca3ba` | `0xdC77bc261D3E890FaA53c8910cD85173d9fb926d` | `0x5aF5194B4b0909eB978e3Cf1e25333852277f07D` | 540 | `0x5452414e534645525f41535345545f4641434554000000000000000000000000` (`TRANSFER_ASSET_FACET`) | `0x4DA7608C331b8f135df5b985018933780eCd089D` | 3 |
| 26594622 | 2026-12-09 | `0x839f506082287028c4f2c94b679cd4bf963cb5408031470b07bee6f6b59ca3ba` | `0xdC77bc261D3E890FaA53c8910cD85173d9fb926d` | `0x5aF5194B4b0909eB978e3Cf1e25333852277f07D` | 542 | `0x4e4641545f5052494d455f464143455400000000000000000000000000000000` (`NFAT_PRIME_FACET`) | `0x74d139d6e730F29D62F2Acc6A3b59dF2f2d6D9A8` | 7 |

- No existing call selector changed in either transaction.
- The daily monitor reported the 10 `CCTP_FACET` selectors as issue #19. It reported all 20 as issue #23, observed at block 26598148.
- The 2026-11-23 transaction also emitted `CCTPDomainParametersSet` from the Controller at log index 472. It sets CCTP domain 6 to mint recipient `0x00000000000000000000000061ee4c5157ac876d1f5132dc6832ac4896f533c9`. `getDomainParameters(6)`, read through call selector `0x3c7020e9` on 2026-12-16, returns that recipient with both fee cap rates 0.
- What `0x5aF5194B4b0909eB978e3Cf1e25333852277f07D` is was not determined.

## Verification behaviour

`pau-verify.ts` runs ONE `eth_call` per Controller to `Controller.getDispatches(bytes4[])` with exactly the
call selectors present in the transaction, and compares the answer to the frozen entries.

The check covers these calls to a PAU AdministeredAgent:

- the transaction's own call;
- a MultiSend entry;
- a call of an embedded Safe transaction: an `execTransaction`, as the transaction's own call or as a MultiSend entry, whose inner call, or an entry of whose inner MultiSend batch, goes to an AdministeredAgent.

It also covers the inner call of a PAS Configurator `callControllerAction`, as the transaction's own call or as a MultiSend entry, when the controller is a PAU Controller with a frozen table. `pauControllerActionTargets` reads the Controller and the inner call selector. The outcome belongs to the decoded inner call, the child of the controller action: verified hides the child's frozen-table note, mismatch withholds the child's decoding with one high summary entry, and unavailable shows the note in a banner above the child. The CLI shows the note on the child.

`pauKeyedVerificationTargets` returns the Controllers and call selectors of one call, by key. `pauEmbeddedCalls` reads the embedded calls from the `execTransaction` calldata. `pauControllerActionCall` reads the inner call of a controller action. `mergePauVerificationTargets` joins the selectors of every call into one target per Controller. `pauVerificationFor` gives each call the part of the answer that concerns its own selectors. Each covered call has its own outcome.

| Case | Condition | Behaviour |
| --- | --- | --- |
| verified | every frozen entry for the call matches the chain | The decoding renders. No banner renders. The card does not show the frozen-table note. |
| unavailable | no RPC, no network, a malformed answer, a wrong-length answer, or no frozen entry among the call selectors | The decoding renders. A banner above the card shows the frozen-table note. Its Details show the Controller, the frozen block and each call selector, in full, as rows. |
| mismatch | at least one frozen entry for the call differs | The decoding is **withheld**. A high-risk block states that the on-chain mapping differs, shows the frozen and on-chain facet and delegate selector in full, and shows the raw calldata. The review summary counts one high entry for the call. |

The `getDispatches` call has a time limit of 10 seconds (`PAU_DISPATCH_CHECK_TIMEOUT_MS`). When the RPC endpoint does not answer in that time, the outcome is unavailable.

A transport problem never produces a mismatch. A mismatch banner that fires on a network
hiccup is a banner a signer learns to ignore.

The check goes one level of embedded Safe transaction deep. A PAU call inside a Safe transaction that is itself inside an embedded Safe transaction is not covered. Its card shows the frozen-table note.

The check runs in the web UI only. **The CLI is permanently in the `unavailable` case**, and
every decoding carries the frozen-table note.

## Max slippage

`setMaxSlippage` is stored inverted relative to the usual convention. It is not how much
deviation is allowed. It is how close to expected the result must be, scaled to 1e18.

Both facets that expose it compute the same check. `UniswapV3Facet._validateMinAmount`
computes `minAmountThreshold = expected * maxSlippage / 1e18`. `AaveFacet.deposit` requires
`amountReceived >= amount * maxSlippage / 1e18`.

| Value | Reading |
| --- | --- |
| `999000000000000000` | the result must be at least 99.9% of expected, so 0.1% tolerance |
| `1000000000000000000` | no slippage allowed |
| `0` | the unconfigured state — both facets `require(maxSlippage != 0)` and revert with `max-slippage-not-set` |
| above `1000000000000000000` | demands more than the expected amount, so every operation that reads it reverts |

Both readings of the number fail dangerously, in opposite directions. A signer applying the
usual convention reads `999000000000000000` as "99.9% slippage allowed" and waves through a
value that is strict, and reads `0` as maximum safety.

| Facet | Keyed by | Read by |
| --- | --- | --- |
| `UniswapV3Facet` | pool | `addLiquidity`, `removeLiquidity` |
| `AaveFacet` | aToken market | `deposit` |

The decoder states this scope in an Applies to row: `addLiquidity and removeLiquidity in this pool. Not swaps.` for Uniswap and `deposit into this aToken.` for Aave.

For the value 0, the Max slippage row reads `0` and the title says `0, the unset state`. A medium warning states which operations revert. The source lines are:

| Facet | Warning | Source |
| --- | --- | --- |
| `AaveFacet` | `With max slippage 0, deposits through the Controller revert.` | `AaveFacet.sol` lines 100-102. `withdraw` does not read the value. |
| `UniswapV3Facet` | `With max slippage 0, addLiquidity and removeLiquidity through the Controller revert.` | `UniswapV3Facet.sol` lines 364 and 668 (`addLiquidity`), 438 and 897 (`removeLiquidity`). `swap` does not read the value. |

`UniswapV3Facet.swap` is **not** bounded by max slippage. The facet bounds it by
`maxTickDelta` against the TWAP and by the caller's own minimum output.

Live values read through Grove's wired `getMaxSlippage` call selector `0xa91abea2` on
2026-08-20: the Uniswap v3 AUSD/USDC pool `0xbAFeAd7c60Ea473758ED6c6021505E8BBd7e8E5d` returns
`999000000000000000`. Every other address returns `0`, because the mapping is keyed by pool
rather than by token and only that pool is configured.

## Max exchange rate

`ERC4626Facet.setMaxExchangeRate(address token, uint256 shares, uint256 maxExpectedAssets)` moves no funds. It stores one value per vault. The two numeric arguments are not stored.

Source: `lib/diamond-pau/src/facets/erc4626/ERC4626Facet.sol`, verified on Sourcify for `0x1dCA18608c89174181153E786778705b4A0E1a06`.

| Fact | Source |
| --- | --- |
| The stored value is `EXCHANGE_RATE_PRECISION * maxExpectedAssets / shares`, rounded down | lines 84-86, 217-225 |
| `EXCHANGE_RATE_PRECISION` is `1e36` | line 66 |
| `maxExpectedAssets` 0 stores 0, before `shares` is checked | lines 218-219 |
| `shares` 0 with a non-zero `maxExpectedAssets` reverts with `ERC4626Facet/zero-shares` | line 222 |
| `deposit` requires `1e36 * amount / sharesReceived` to be at most the stored value | lines 120-123 |
| `withdraw` and `redeem` do not read it | lines 132-187 |
| The caller must hold `DEFAULT_ADMIN_ROLE`, not `ALLOCATOR_ROLE` | line 80 |
| An unset vault reads 0 | `IERC4626Facet.sol` line 120 |

Two readings of the stored value fail.

- The value counts raw asset units per raw share unit, times 1e36. It equals 1e36 at one asset per share only when the vault and its asset have the same decimals. The vault `0x802148D518A6De2aF866f9A61ffB5e5C39156dB2` has 18-decimal shares over USDC (6 decimals). One USDC per share is `1e36 * 1e6 / 1e18 = 1e24`.
- A stored 0 is not "no cap". A deposit with a non-zero computed rate reverts, so 0 blocks deposits into that vault.

The decoder states the stored value in full in the title. A Stored rate row appears only for the two special cases, `maxExpectedAssets` 0 and `shares` 0, and each has a warning.

Live value read through the second Controller's wired `getMaxExchangeRate` call selector `0x9d6e4747` on 2026-10-16: vault `0x802148D518A6De2aF866f9A61ffB5e5C39156dB2` returns `2000000000000000000000000`, which is 2 USDC per share. It was set in the wiring transaction `0x8d5df19c9ba9da856ac5cf7ff7455ba898a077615145b69f2fb0b08ee5be02d4` (event `ERC4626MaxExchangeRateSet`).

The AdministeredAgent holds `ALLOCATOR_ROLE` only (see **The second Controller**). A `setMaxExchangeRate` sent through it reverts unless the agent is given `DEFAULT_ADMIN_ROLE`. The decoder still decodes it, and a Role row under the details names the required role.

## TransferAsset, CCTP and NFAT prime facets

The facts each call's title and rows state, and where they come from. Paths are relative to the verified source of each facet (see **Facet provenance**).

`TransferAssetFacet.transfer(address asset, address destination, uint256 amount)`:

| Fact | Source |
| --- | --- |
| The proxy calls `asset.transfer(destination, amount)` | `TransferAssetFacet.sol` lines 44-47 |
| `amount` counts units of `asset`, in its native decimals | `ITransferAssetFacet.sol` line 33 |
| The rate limit is keyed by `asset` and `destination` | `TransferAssetFacet.sol` lines 42, 62-69 |
| The caller must hold `ALLOCATOR_ROLE` | `TransferAssetFacet.sol` line 40 |

`CCTPFacet.transfer(uint256 amount, uint32 destinationDomain, uint64 feeCapRate)`:

| Fact | Source |
| --- | --- |
| `amount` counts USDC, 6 decimals. The token is the facet's immutable `usdc` | `ICCTPFacet.sol` line 77, `CCTPFacet.sol` lines 89, 158 |
| The mint recipient is read from storage for `destinationDomain`, not from the call | `CCTPFacet.sol` lines 147-149 |
| `feeCapRate` is in basis points. 10000 is 100% | `CCTPFacet.sol` line 70, `ICCTPFacet.sol` line 79 |
| `destinationDomain` is a CCTP domain identifier | `ICCTPFacet.sol` line 78 |
| A transfer above the per-message burn limit is split into several burns | `CCTPFacet.sol` lines 160-171 |
| Each burn caps its fee at `burn * feeCapRate / 10000`, rounded down. The caps of all burns add up to at most `amount * feeCapRate / 10000` | `CCTPFacet.sol` line 166 |

The decoder states the fee cap for the call in full in a Fees row: `At most N basis points of the amount. That is at most Y USDC for this transfer.` A Recipient row tells a signer to read the recipient before signing: `The call does not carry the recipient. Before signing, read the recipient for Base with getDomainParameters(6) on the PAU Controller.` A Read selector row holds the call selector of `getDomainParameters(uint32)` on the same Controller and facet.

The decoder names a CCTP domain from Circle's official list, https://developers.circle.com/cctp/supported-domains, section "Domain identifiers", read on 2026-12-17 (`CCTP_DOMAIN_NAMES` in `pau-common.ts`). Domain 6 renders as `Base (CCTP domain 6)` in a title and `6 (Base)` in the Destination domain row. A domain not on the list renders as `CCTP domain N` in a title and `N` in the row. The list holds only the domains in that table. Circle lists Noble, domain 4, as CCTP V1 only. CCTPFacet calls the CCTP V2 `depositForBurn` (`CCTPFacet.sol` lines 16-23), so domain 4 is not on the list.

`CCTPFacet.setDomainParameters(uint32 destinationDomain, bytes32 recipient, uint32 minFeeCapRate, uint32 maxFeeCapRate)`:

| Fact | Source |
| --- | --- |
| It stores the recipient and both fee cap rates for the domain. It moves no funds | `CCTPFacet.sol` lines 124-128 |
| A later call for the same domain replaces them | `CCTPFacet.sol` lines 124-128 |
| The stored field is `mintRecipient` | `ICCTPFacet.sol` lines 18-22 |
| `recipient` is a bytes32-encoded address that receives minted USDC | `ICCTPFacet.sol` line 64 |
| Both fee cap rates are in basis points | `ICCTPFacet.sol` lines 65-66 |
| A zero recipient, a minimum above the maximum, or a maximum of 10000 or more reverts | `CCTPFacet.sol` lines 119-122 |
| The caller must hold `DEFAULT_ADMIN_ROLE`, not `ALLOCATOR_ROLE` | `CCTPFacet.sol` line 117 |

The decoder reads an address from `recipient` one way only. When the high 12 bytes are zero, it shows the low 20 bytes as a checksummed address in a `Mint recipient on Base` row (or `on CCTP domain N`), with its address-book result, and keeps the bytes32 in the details. When they are not zero, it shows the bytes32 in a Recipient (bytes32) row. It does not read any other encoding. The title and the Effect row name the domain as the transfer does. A Role row under the details names `DEFAULT_ADMIN_ROLE`.

`NFATPrimeFacet` `subscribe(address facility, uint256 amount, bytes data)`, `withdraw(address facility, uint256 amount)` and `collect(address facility, uint256 tokenId, uint256 amount)`:

| Fact | Source |
| --- | --- |
| Every `amount` counts units of the facility's gem token, which the facet reads as `facility.gem()` at execution | `NFATPrimeFacet.sol` lines 58, 85, 108; `INFATPrimeFacet.sol` lines 50, 58, 67 |
| `subscribe`: the ALMProxy calls `facility.subscribe(amount, data)`, with `data` unchanged | `NFATPrimeFacet.sol` line 64 |
| `data` is an arbitrary subscribe payload | `INFATPrimeFacet.sol` line 59 |
| `withdraw` and `collect` revert on `amount` 0 | `NFATPrimeFacet.sol` lines 82, 105 |
| All three require `ALLOCATOR_ROLE` | `NFATPrimeFacet.sol` lines 55, 80, 103 |

The decoder shows every byte of `data` in a Data passed to the facility row. For empty `data`, the row reads `empty`. It does not decode it. The forwarded-call rule (`packages/core/src/utils/forwarded-calls.ts`) applies to one-layer decodings only. A custom decoding such as this one does not run it, as for every other custom decoder.

The CCTP token and messenger addresses were read through the second Controller's wired views on 2026-12-16: `usdc()` at call selector `0x3520c914` returns `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`, and `cctp()` at call selector `0xf9b8d11c` returns `0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d`.

## Amount denomination

Amounts are denominated by the facet function, not by the call target. A denomination is
recorded only where the facet source names the unit. It is keyed by facet contract name and
signature, because facet function names collide.

| Facet function | Denomination | Source |
| --- | --- | --- |
| `USDSFacet.mint(uint256)` | USDS, 18 | parameter is `usdsAmount` |
| `USDSFacet.burn(uint256)` | USDS, 18 | parameter is `usdsAmount` |
| `PSMFacet.swapUSDCToUSDS(uint256)` | USDC, 6 | parameter is `usdcAmount` |
| `PSMFacet.swapUSDSToUSDC(uint256)` | USDC, 6 | parameter is `usdcAmount` |
| `BasinFacet.deposit(address,address,uint256,uint256)` | parameter 1 | `amount` counts units of `asset` |
| `BasinFacet.withdraw(address,address,uint256,uint256)` | parameter 1 | `maxAmount` counts units of `asset` |
| `ERC4626Facet.deposit(address,uint256,uint256)` | parameter 0 | `minSharesOut` counts shares of the vault `token` |
| `ERC4626Facet.withdraw(address,uint256,uint256)` | parameter 0 | `maxSharesIn` counts shares of the vault `token` |
| `ERC4626Facet.redeem(address,uint256,uint256)` | parameter 0 | `shares` counts shares of the vault `token` |
| `ERC4626Facet.setMaxExchangeRate(address,uint256,uint256)` | parameter 0 | `shares` counts shares of the vault `token` |
| `TransferAssetFacet.transfer(address,address,uint256)` | parameter 0 | `amount` counts units of `asset` |
| `UniswapV3Facet.swap(address,address,uint256,uint256,uint24)` | parameter 1 | `amountIn` counts units of `tokenIn` (`UniswapV3Facet.sol` lines 322-338) |
| `CCTPFacet.transfer(uint256,uint32,uint64)` | USDC, 6 | `amount` is USDC, 6-decimal precision |

The two Basin entries denominate against **parameter 1**, which is `asset`. Parameter 0 is the
Basin. The signature is `deposit(address basin, address asset, uint256 amount, uint256
minSharesOut)`.

The four ERC4626Facet entries denominate share amounts against **parameter 0**, which is the vault. The facet measures shares as the change in `IERC20Like(token).balanceOf(proxy)` (`ERC4626Facet.sol` lines 111-118 and 143-155), so a share counts units of the vault's own ERC-20 token. A vault in `CONTRACTS_BY_NETWORK` scales: sUSDS `0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD` renders as `N = X sUSDS`. The vault in the observed transactions, `0x802148D518A6De2aF866f9A61ffB5e5C39156dB2`, is not in the registry, so its share amounts render as bare integers with a note that names it.

`PSMFacet.swapUSDSToUSDC` takes the USDC received, not the USDS spent. The USDS spent is exactly `usdcAmount * 1e12`, and a USDS spent row states the amount, for example `1,000,000 USDS`. The sources:

| Fact | Source |
| --- | --- |
| The facet computes `usdsAmount = usdcAmount * to18ConversionFactor()` | `PSMFacet.sol` line 102 (PSMFacet `0xE4A5dAc768a310cc2316f258901b32E499653064`, Sourcify match) |
| It converts that USDS to DAI 1:1 through DaiUsds `usdsToDai` | `PSMFacet.sol` lines 105-113; `DaiUsds.sol` lines 78-83 (`0x3225737a9Bbb6473CB4a45b7244ACa2BeFdB276A`, Sourcify match) |
| It buys USDC with `buyGemNoFee`, which passes a fee rate of 0 | `PSMFacet.sol` line 119; `DssLitePsm.sol` lines 375-377 (`0xf6e72Db5454dd049d0788e411b06CfAF16853042`, Sourcify exact match) |
| With a fee rate of 0, the PSM takes `gemAmt * to18ConversionFactor` DAI | `DssLitePsm.sol` lines 387-395 |
| `to18ConversionFactor` is immutable, `10 ** (18 - gem.decimals())` | `DssLitePsm.sol` lines 70 and 184 |
| `psm` is an immutable of the facet, and `to18ConversionFactor()` reads it | `PSMFacet.sol` lines 63 and 190-192 |

`to18ConversionFactor()` on the PSMFacet returned `1000000000000` on 2026-12-17. It also returned that value through the second Controller's call selector `0xa50e742a` on 2026-10-16.

The USDS and USDC addresses were read from the Grove Controller's own wired views on
2026-08-20: `usds()` at call selector `0x3ca47c53` returns
`0xdC035D45d973E3EC169d2276DDab16f1e407384F`, and `usdc()` at call selector `0xca222cae`
returns `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`. Decimals come from
`CONTRACTS_BY_NETWORK`, never from a chain call.

The second Controller returns the same two addresses on 2026-10-16: `usdc()` at call selector `0xca222cae` and `usds()` at call selector `0x2b245db3`, both on the same PSMFacet.

Every other numeric parameter renders as a bare integer, which keeps the decimals picker in
the UI live. This matches the rule documented in
`packages/core/src/utils/token-decimals.ts`.

A second table records the parameters that **are** amounts but that this build cannot scale.
For those, the title or row names what the raw integer counts. That statement lands only there, so a
`deadline` or a `tokenId` is not told it has an undetermined denomination.

| Facet function | Parameter | Why no scale |
| --- | --- | --- |
| `UniswapV3Facet.swap` | `minAmountOut` | counts units of the token received, which the pool decides and the calldata does not name |
| `UniswapV3Facet.removeLiquidity` | `liquidity` | counts Uniswap v3 liquidity units, not tokens |
| `BasinFacet.deposit` | `minSharesOut` | counts Basin shares, whose decimals belong to the Basin contract |
| `BasinFacet.withdraw` | `minConversionRate` | is a rate, not an amount |
| `AaveFacet.deposit` | `amount` | counts units of the underlying token of the aToken, which the facet reads at execution and the calldata does not name |
| `AaveFacet.withdraw` | `amount` | counts units of the underlying token of the aToken |
| `ERC4626Facet.deposit` | `amount` | counts units of the vault asset, `token.asset()`, which the calldata does not name |
| `ERC4626Facet.withdraw` | `amount` | counts units of the vault asset |
| `ERC4626Facet.redeem` | `minAssetsOut` | counts units of the vault asset |
| `ERC4626Facet.setMaxExchangeRate` | `maxExpectedAssets` | counts units of the vault asset |
| `NFATPrimeFacet.subscribe` | `amount` | counts units of the facility gem token |
| `NFATPrimeFacet.withdraw` | `amount` | counts units of the facility gem token |
| `NFATPrimeFacet.collect` | `amount` | counts units of the facility gem token |

`UniswapV3Facet.addLiquidity` and `removeLiquidity` carry their amounts inside `TokenAmounts`
tuples. Those render as tuples with every component in full and are not scaled: `amount0` and
`amount1` are denominated in the pool's own tokens, which are a property of the pool contract
and are not in the calldata.

## Rendering rules

The decoding uses the plain-language format of the call-tree decoders (`tree-common.ts`, `call-tree.ts`). The CLI and the web UI render it the same way as a Bundler3 or LockstakeEngine decoding.

**Each call renders once.** The batch carries no per-call rows. Every fact about a call belongs to that call: its target is the Contract row, and its complete calldata is under the details.

The batch renders as:

| Part | Content |
| --- | --- |
| Title | `The Safe sends N calls through the Sky Parallelized Allocation Unit (PAU) AdministeredAgent.` The renderers replace "The sender" with the name of the account that sends the call. |
| Note | the frozen-table note (see below) |
| Warnings | batch arrays of different lengths, a call that sends ETH, bytes after the outer arguments |
| Details | the signature and the call count |

One Controller call renders as:

| Part | Content |
| --- | --- |
| Location | `Call 1`, `Call 2`, and so on |
| Title | one sentence built from the decoded arguments, for example `The PAU Controller sends 250,000 USDC from the ALMProxy to the address in the Destination row.` |
| Contract | the Controller address, in full, with its address-book result |
| Rows | the addresses the call names (token, pool, vault, facility, destination, mint recipient), in full, with their address-book results; amounts the title does not state; the facts the facet source fixes, as short sentences; ETH sent, when it is not 0 |
| Warnings | the call's own findings |
| Details | the signature; the facet name and address; the call selector sent; the delegate selector executed; the integration id and its label; the ETH value when it is 0; the raw parameters; the complete calldata |

Other rules:

- A title never carries a hex address. It names a known contract by its registry label, or points to the row that holds the address.
- Both selectors are always shown, under the details. They differ on every wire.
- Addresses, `bytes4` selectors, `bytes32` values, `bytes` arguments, and calldata render in full. A resolved label is shown beside the full value, never in place of it.
- An amount renders in readable units where the facet source pins its token and the token is in the registry. Otherwise it renders as raw units, with what the units count, for example `1000000000000 raw units of the vault asset`. The raw integer stays in the parameters.
- Tick bounds render as raw `int24` values in the title. `setMaxTickDelta` renders a tick count in the title, with a row that states that it caps the distance from the TWAP for a swap. `setTWAPSecondsAgo` renders seconds in the title. A swap's `tickDelta` renders as a raw `uint24` value, with the fact that it bounds the swap price against the TWAP. An `addLiquidity` position of 0 states that the call mints a new position.
- Facts a signer does not act on, such as the role a call requires, go under the details.
- A Controller call keeps its own warnings. They are not copied to the batch. The batch takes the highest risk of its calls. A renderer shows a rating only on a call with a finding.
- A call the decoder cannot name renders as `Not decoded`, with the reason in its warning and its calldata under the details. The CLI prints that calldata by default.
- `call` renders as a batch of one. Its ETH value detail row names the value sent to the agent instead of a number, because `call` forwards `msg.value` and the calldata does not carry it.

### The frozen-table caveat

A decoding carries one note: `Function names are from the PAU routing table as of 16 Dec 2026.` The date is the `frozenAtDate` of the Controller's own table, in the format `D Mon YYYY`. It is emitted **once for the batch**, not once per call:
it is the same for every call, and repeating it under each one buried the arguments. A batch that reaches two Controllers with different table dates carries one note for each date.

Its opening words are the exported constant `PAU_FROZEN_TABLE_CAVEAT_PREFIX`, and
`isPauFrozenTableCaveat` recognises it.

The note is not a finding. `hasOwnFinding` and `treeFindings` (`tree-common.ts`) skip it, so neither the CLI verdict nor the web UI verdict counts it.

| Surface | Behaviour |
| --- | --- |
| CLI | shows the note as plain dim text under the batch title, without the warning icon. It makes no network calls, so this note is the only freshness statement. |
| Web UI | leaves the note out of a card that the live check covers (see Verification behaviour). The check reports above that card: a verified result does not render a banner, the unavailable state renders a banner with the same note, and a mismatch withholds the decoding. A card that the check does not cover shows the note as neutral text. |

A MultiSend that carries several `call`s to the agent is several decodings, one per entry. The CLI prints the caveat once for each entry.

## What the decoder does not do

**It does not read chain state.** The dispatch table is frozen and the denominations come from
the table above.

**It does not name a call selector.** A wire's call selector has no recoverable name. The
decoder shows the facet function name, which is accurate for behaviour but is not the name of
the selector sent. Both selectors are shown so this cannot be mistaken.

**It does not decode a Controller without a frozen table.** The call renders as "Not decoded. The
address in the Contract row does not have a frozen PAU dispatch table." A Call selector row holds
the selector. Its warning asks the signer to read `getDispatch` on the address with that selector
and decode the call against the facet it names, or, if the address is not a PAU Controller, to
verify the raw calldata by hand. The call keeps the full calldata and sets `riskLevel: 'high'`.

**It does not decode a call selector absent from the table.** The call renders as `Not decoded`,
with a Call selector row. Its warning reads "The selector in the Call selector row is not in the
frozen dispatch table of this Controller. Before signing, read getDispatch on the Controller with
that selector and decode the call against the facet it names." The frozen block and date are in
the details.

**A call without a 4-byte selector** renders as "Not decoded. The call does not have a 4-byte
selector." with the warning "Before signing, verify the raw calldata by hand." **Arguments that
do not decode** render as "Not decoded. The arguments do not decode as <signature>." with the
warning "Before signing, verify the raw calldata by hand." The decode error is in the details.

**It does not check roles.** A call the facet restricts to `DEFAULT_ADMIN_ROLE` still decodes through the agent, which holds `ALLOCATOR_ROLE` only. For `setMaxExchangeRate` and `setDomainParameters` a Role row under the details names the required role. The role gates of the other facets were not read for this.

**It does not decode the `data` payload of `NFATPrimeFacet.subscribe`.** The payload renders in full in the Data passed to the facility row.

**It does not resolve a CCTP mint recipient.** A `CCTPFacet.transfer` does not carry the recipient. Read `getDomainParameters(destinationDomain)` through call selector `0x3c7020e9` to see it. A domain not on Circle's list renders by number.

## Security properties

- Every decode is re-encoded and byte-compared against the bytes the facet receives, which are
  the signed calldata with its first four bytes replaced by the delegate selector. Those four
  bytes are displayed separately and in full.
- The decoder is pinned to specific AdministeredAgent addresses. It does not match on
  selectors alone.
- A dispatch is resolved only on an exact call-selector match in the frozen table for the
  exact Controller address in the calldata.
- The live check refuses to present a decoding rather than annotating it.
- An undecodable call yields an explicit high-risk entry naming what is missing.

## Regenerating the table

```
ETH_RPC_URL=... node scripts/generate-pau-dispatch.mjs
```

The script calls `integrations()` on each Controller at the current block, fetches each
facet's verified ABI from Sourcify, resolves every delegate selector to a function name and
its inputs, and writes `packages/core/src/decoders/pau-dispatch-table.ts`. It uses plain
`eth_call` only — no `eth_getLogs`, because `integrations()` returns the current state
directly and public nodes refuse wide log ranges.

A wire whose delegate selector is absent from the facet's verified ABI is omitted and
reported. The decoder then treats that call selector as unknown, rather than claiming coverage
it does not have.

Add a Controller by adding an entry to `CONTROLLERS` in the script and regenerating.

Register a new AdministeredAgent by adding an entry to `PAU_ADMINISTERED_AGENTS` in
`pau-agent.ts`. The dispatch tables are shared across agents: a table is selected by the
Controller address in the calldata, not by which agent forwarded the call.

### Last regeneration

Regenerated at block 26644079 on 2026-12-16, after issues #19 and #23. The previous table was frozen at block 26207731 on 2026-10-16. Every field of every entry was compared.

| Controller | Wires before | Wires after | Added | Changed | Removed |
| --- | --- | --- | --- | --- | --- |
| `0xbf83F5974B932c7D842254042717D6A2706CE5eE` | 47 | 47 | 0 | 0 | 0 |
| `0x24169Afb34fAe4D4356BC54Bd80319131e35ca38` | 35 | 55 | 20 | 0 | 0 |

The 20 added wires are the `CCTP_FACET` (10), `TRANSFER_ASSET_FACET` (3) and `NFAT_PRIME_FACET` (7) integrations listed under **Rewiring frequency**. They match the issue #23 table in call selector, facet, delegate selector, signature and integration id. `--check` against the chain at block 26644081 then reported 0 added, 0 changed, 0 removed.

### Facet provenance

Each facet below was fetched from Sourcify for Ethereum mainnet. Every delegate selector resolved against the verified ABI, so no wire was omitted. Every facet was compiled with `0.8.34+commit.80d5c536`.

| Facet | Address | Contract | Sourcify match | Deployed |
| --- | --- | --- | --- | --- |
| `PSMFacet` | `0xE4A5dAc768a310cc2316f258901b32E499653064` | `lib/diamond-pau/src/facets/psm/PSMFacet.sol:PSMFacet` | partial (`match`), creation and runtime | block 25235515, transaction `0x42b747111336792761dc45daecb8cc8fd904a1daf349316e6b9011e85585b17c` |
| `ERC4626Facet` | `0x1dCA18608c89174181153E786778705b4A0E1a06` | `lib/diamond-pau/src/facets/erc4626/ERC4626Facet.sol:ERC4626Facet` | partial (`match`), creation and runtime | block 25235515, transaction `0x83a10561ff4b10b299038d6ddf3013b9964e0edc7b2d7cf20041e412cb3ea3eb` |
| `CCTPFacet` | `0xADf62692340e46EF90336f2e75ce3b37f1148873` | `lib/diamond-pau/src/facets/cctp/CCTPFacet.sol:CCTPFacet` | exact (`exact_match`), creation and runtime | block 25235515, transaction `0x6c53b279bbd30da02cbde04a2aaa6f2d46abb7ecc1e0410b111cd4b254adbf73` |
| `TransferAssetFacet` | `0x4DA7608C331b8f135df5b985018933780eCd089D` | `lib/diamond-pau/src/facets/transfer-asset/TransferAssetFacet.sol:TransferAssetFacet` | exact (`exact_match`), creation and runtime | block 25235515, transaction `0x4b2e458b08a6c81f3d1f1c02e02e7d63411e1efb69d8f5536bdf05000e83ffca` |
| `NFATPrimeFacet` | `0x74d139d6e730F29D62F2Acc6A3b59dF2f2d6D9A8` | `src/facets/nfat-prime/NFATPrimeFacet.sol:NFATPrimeFacet` | exact (`exact_match`), creation and runtime | block 26442692, transaction `0xe763ce11bef057249d5cfd594520565b9d6007f01c77d402139eca8f83eca9ae` |

- A partial match proves the bytecode. It does not prove that the source comments and file paths are the originals.
- An exact match also proves the metadata hash, so the source files and comments are the ones compiled.
- The `NFATPrimeFacet` source path does not start with `lib/diamond-pau/`. It was compiled from a different project layout than the other facets. Which repository it comes from was not determined.

## The monitor

`.github/workflows/pau-dispatch.yml` runs daily and on manual dispatch. It regenerates the map
from the chain and diffs it against the committed table.

It **files an issue only**. It never commits and never auto-updates the table.

The issue body separates two cases.

| Case | Meaning | Issue wording |
| --- | --- | --- |
| additive | a call selector is wired on chain and absent from the table | regenerate the table to gain coverage; no existing entry is affected |
| changed or removed | a call selector the table already covers now resolves elsewhere, or is gone | REMAP DETECTED — the frozen table may mislabel calls; update immediately |

Every affected selector is listed with both the frozen and the on-chain facet, delegate
selector, function and integration id, in full.

An unreachable RPC or a missing `ETH_RPC_URL` secret exits quietly and does not fail the run. A difference that cannot be filed as an issue fails one run, and the issue text appears in the log and the job summary. Later runs show the same difference as a warning until it changes or goes away.

Run the same diff by hand with:

```
ETH_RPC_URL=... node scripts/generate-pau-dispatch.mjs --check
```

## Scope

The frozen tables cover two Controllers. The `PAUFactory`
`0x69A5d548830AC2A4Ba90A44a2C75BDA71f97fc66` has emitted eight `ControllerDeployed` events;
the other six Controllers are dormant after setup and are not covered.

| Controller | Wires frozen | Facets |
| --- | --- | --- |
| `0xbf83F5974B932c7D842254042717D6A2706CE5eE` | 47 | `BasinFacet`, `PSMFacet`, `UniswapV3Facet`, `USDSFacet` |
| `0x24169Afb34fAe4D4356BC54Bd80319131e35ca38` | 55 | `AaveFacet`, `CCTPFacet`, `ERC4626Facet`, `NFATPrimeFacet`, `PSMFacet`, `TransferAssetFacet`, `USDSFacet` |

State-changing wires on Grove's Controller:

| Integration | Call selector | Delegate selector | Facet function |
| --- | --- | --- | --- |
| `USDS_FACET` | `0xa5b7e02d` | `0xa0712d68` | `mint(uint256)` |
| `USDS_FACET` | `0x48d63a13` | `0x42966c68` | `burn(uint256)` |
| `USDS_FACET` | `0xbc4bf322` | `0x6817031b` | `setVault(address)` |
| `PSM_FACET` | `0x8c88adef` | `0x115c48d5` | `swapUSDCToUSDS(uint256)` |
| `PSM_FACET` | `0x3f45168c` | `0x5acb7053` | `swapUSDSToUSDC(uint256)` |
| `BASIN_FACET` | `0xe4696d83` | `0x20e8c565` | `deposit(address,address,uint256,uint256)` |
| `BASIN_FACET` | `0xa51e3864` | `0x7bfe950c` | `withdraw(address,address,uint256,uint256)` |
| `UNISWAP_V3_FACET` | `0xf8692e56` | `0xb40b7e0b` | `swap(address,address,uint256,uint256,uint24)` |
| `UNISWAP_V3_FACET` | `0x1c72ed54` | `0x4443e82d` | `addLiquidity(address,uint256,(int24,int24),(uint256,uint256),(uint256,uint256),uint256)` |
| `UNISWAP_V3_FACET` | `0x669ca079` | `0x69ee06c3` | `removeLiquidity(address,uint256,uint128,(uint256,uint256),uint256)` |
| `UNISWAP_V3_FACET` | `0x140aad6a` | `0x73d76dbe` | `setMaxSlippage(address,uint256)` |
| `UNISWAP_V3_FACET` | `0x25eb3da5` | `0x690b2c22` | `setMaxTickDelta(address,uint24)` |
| `UNISWAP_V3_FACET` | `0x3c32faa3` | `0xf380eb03` | `setTWAPSecondsAgo(address,uint32)` |
| `UNISWAP_V3_FACET` | `0x59301309` | `0x62f609da` | `setLiquidityLowerTickBound(address,int24)` |
| `UNISWAP_V3_FACET` | `0xb1068e83` | `0x916afd77` | `setLiquidityUpperTickBound(address,int24)` |

The remaining 32 wires are views. They are frozen too, so a view included in a batch decodes
rather than reading as unknown.

State-changing wires on Controller `0x24169Afb34fAe4D4356BC54Bd80319131e35ca38`:

| Integration | Call selector | Delegate selector | Facet function |
| --- | --- | --- | --- |
| `AAVE_FACET` | `0x0599d5f2` | `0x47e7ef24` | `deposit(address,uint256)` |
| `AAVE_FACET` | `0xdb42c44d` | `0xf3fef3a3` | `withdraw(address,uint256)` |
| `AAVE_FACET` | `0x0c61b8e5` | `0x73d76dbe` | `setMaxSlippage(address,uint256)` |
| `USDS_FACET` | `0xa5b7e02d` | `0xa0712d68` | `mint(uint256)` |
| `USDS_FACET` | `0x48d63a13` | `0x42966c68` | `burn(uint256)` |
| `USDS_FACET` | `0xbc4bf322` | `0x6817031b` | `setVault(address)` |
| `PSM_FACET` | `0x8c88adef` | `0x115c48d5` | `swapUSDCToUSDS(uint256)` |
| `PSM_FACET` | `0x3f45168c` | `0x5acb7053` | `swapUSDSToUSDC(uint256)` |
| `ERC4626_FACET` | `0xfc78974a` | `0x0efe6a8b` | `deposit(address,uint256,uint256)` |
| `ERC4626_FACET` | `0xd04771b8` | `0xb5c5f672` | `withdraw(address,uint256,uint256)` |
| `ERC4626_FACET` | `0xe7accdce` | `0x2b83cccd` | `redeem(address,uint256,uint256)` |
| `ERC4626_FACET` | `0xa3124407` | `0x7011df99` | `setMaxExchangeRate(address,uint256,uint256)` |
| `TRANSFER_ASSET_FACET` | `0x56ebb17a` | `0xbeabacc8` | `transfer(address,address,uint256)` |
| `CCTP_FACET` | `0xd82592c1` | `0xb9bbdcf2` | `transfer(uint256,uint32,uint64)` |
| `CCTP_FACET` | `0x6969ad0b` | `0x0f32bb10` | `setDomainParameters(uint32,bytes32,uint32,uint32)` |
| `NFAT_PRIME_FACET` | `0xe2f5e974` | `0xd0804281` | `subscribe(address,uint256,bytes)` |
| `NFAT_PRIME_FACET` | `0xba6cfa89` | `0xf3fef3a3` | `withdraw(address,uint256)` |
| `NFAT_PRIME_FACET` | `0x440a8b3b` | `0xacc10f11` | `collect(address,uint256,uint256)` |

The remaining 37 wires on this Controller are views and pure functions. They decode through the generic table entry and have no special rendering.

`0x73d76dbe` is the delegate selector of `setMaxSlippage(address,uint256)` on both
`UniswapV3Facet` and `AaveFacet`. The call selectors differ, and so do the facets.

`0xf3fef3a3` is the delegate selector of `withdraw(address,uint256)` on both `AaveFacet` and `NFATPrimeFacet`. The call selectors are `0xdb42c44d` and `0xba6cfa89`. The rendering is keyed by facet name, so each gets its own amount note.

## Test fixtures

Five fixtures under `packages/ui/src/dev/fixtures/` carry the real MultiSend payloads of five
executed mainnet transactions from Grove's allocator Safe
`0x9187807e07112359C481870feB58f0c117a29179`. The dev Safe API mock serves them by nonce.

| Nonce | Fixture | On-chain transaction |
| --- | --- | --- |
| 8 | `pau-usds-mint-basin-deposit` | `0xf1743edb3af61c1afd977d81f07f6ab86f9be2fc3f9c1b437d9dda6a89b9c463` |
| 9 | `pau-basin-withdraw-psm-burn` | `0x079475f4b28e2f14e2a031a91e49b7f55a8956a178411edef9ff8cb337808d11` |
| 10 | `pau-uniswap-v3-swap` | `0xe10ab6c75c5dcaab66bbfd8e6357e3689e539e5096ad6c120889631e9ea812f0` |
| 11 | `pau-uniswap-v3-add-liquidity` | `0xc216282df3644236c0c05bfebf1f3365ac2f0ef167fa6d309e0c3597d658f45f` |
| 12 | `pau-uniswap-v3-remove-liquidity` | `0x84e559568bab4ffe12b7070587094f314bf20fdaea62474974d8c3993474658e` |

Each fixture carries the real payload with the Safe address replaced by the mock sentinel
`0xfeEDfaCeFeEdFaceFEedFACefEEDFaCEfEeDfAce`. Its `safeTxHash` is the one computed for the
sentinel Safe, not the recorded on-chain one, so the app shows the match state.

`pau-agent.test.ts` reads these fixture files directly, so a fixture that stops decoding fails
the test suite rather than only looking wrong in a browser.

The PSM and ERC-4626 tests for the second Controller use the real Controller calldata of nonces 22, 23 and 24 of Safe `0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26`, inline in `pau-agent.test.ts`. They decode it through `batchCall` and through `call`. `swapUSDCToUSDS` and `setMaxExchangeRate` have no executed transaction yet, so their calldata is built from the facet ABI.

The tests for the TransferAsset, CCTP and NFAT prime facets use synthetic calldata built from the facet ABI. They decode each rendered function through `batchCall` and through `call`, and check a trailing byte and a non-canonical argument word inside the forwarded call.

| Nonce | safeTxHash | Calls | On-chain transaction |
| --- | --- | --- | --- |
| 22 | `0x258d719cff23b4c21250933e471645f28e1c8ed8d10cb3692c16e4c30b8163e9` | `mint`, `swapUSDSToUSDC`, `deposit`, each through `call` in a MultiSend | `0x0c7bc66495352a4f9789c3e8a2dc12a0ab67e6f87e43587b0c674ba4d178e04f` |
| 23 | `0xf3f4dac699606e56bfb467feb0f06fe9560e6060dc84d464554d19eb69903dfe` | `withdraw` through `call` | `0xc4eb6066f737e4447321579132aac8b6ddd33ab78c0f06059bb5a131f7d7661b` |
| 24 | `0xb361e998b3b5c25c2c536f83ad558efdb2d24e1209a50b06d26c0a5e4aba4fda` | `redeem` through `call` | `0xc947abb97ae0f6ab62b8e8c3cd7531c36429ae86b4f880dfbb7ade191d542dc1` |

The mismatch path is tested against a synthetic `getDispatches` answer, not against altered
argument bytes. Altered arguments would produce a canonical call that still round-trips and
still resolves to the same function, which tests nothing. The failure this check exists for is
a rewired selector.

## What is not determined

- **Whether call selectors have recoverable names.** No naming scheme was tested against them.
- **Who operates the allocator Safes.** Only that Safes `0x9187807e07112359C481870feB58f0c117a29179` and `0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26` originate the calls, and that Safe `0x29c5A20A49A0D522A3714af97C517a908946b6A8` is an actor that has not called the agent.
- **What vault `0x802148D518A6De2aF866f9A61ffB5e5C39156dB2` is.** Its `name()` returns "Osero x Gauntlet USDC Prime", `symbol()` returns "ogusdcp", `decimals()` returns 18 and `asset()` returns USDC. It is not verified on Sourcify.
- **Which sub-DAO owns Controller `0x24169Afb34fAe4D4356BC54Bd80319131e35ca38`.**
- **Whether remapping is prevented anywhere in the contracts.** Absence over eleven weeks was
  measured. The code paths were not audited to establish whether a remap is prevented or
  merely unexercised.
- **The Safe Transaction Service's decoding of other AdministeredAgents.** It was queried for Safe `0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26` on 2026-10-16 only. It returns `dataDecoded: null` for `batchCall` (nonce 1). It decodes `call(address,bytes)` and leaves the Controller call as `bytes` (nonces 22 to 25).
