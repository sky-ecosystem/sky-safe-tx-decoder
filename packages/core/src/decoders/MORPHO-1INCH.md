# Morpho Bundler3, 1inch limit-order and embedded Safe transaction decoders

Reference for the call-tree decoders in this directory.

- `call-tree.ts`: the dispatcher, and the top-level decoders for Bundler3, AggregationRouterV6 and the UsdsPsmWrapper.
- `tree-common.ts`: shared node helpers and the re-encode check.
- `morpho-bundler3.ts`: Bundler3 and GeneralAdapter1.
- `oneinch-router.ts`: AggregationRouterV6 `fillOrder` and `fillContractOrder`.
- `usds-psm-wrapper.ts`: UsdsPsmWrapper `sellGem` and `buyGem`.
- `safe-exec.ts`: a Safe `execTransaction` inside a decoded call, and strict MultiSend parsing.
- `erc20.ts`: ERC-20 `approve`, `transfer` and `transferFrom` inside a decoded call.
- `typed-data.ts`: EIP-712 signature recovery for signed messages found in calls. The 1inch order is the one format registered.
- `../security/embedded-transactions.ts`: the safeTxHash of a Safe transaction embedded in a decoded call, at the nonce it runs at.

## Contracts

Every ABI fragment, struct layout, selector and bit position in these decoders is transcribed from the source verified on Sourcify. Each selector below was computed from that verified ABI.

| Contract | Address | Sourcify contract | Compiler | Match |
| --- | --- | --- | --- | --- |
| Morpho Bundler3 | `0x6566194141eefa99Af43Bb5Aa71460Ca2Dc90245` | `src/Bundler3.sol:Bundler3` | `0.8.28+commit.7893614a` | partial (runtime `match`, creation not matched) |
| Morpho GeneralAdapter1 | `0x4A6c312ec70E8747a587EE860a0353cd42Be0aE0` | `src/adapters/EthereumGeneralAdapter1.sol:EthereumGeneralAdapter1` | `0.8.28+commit.7893614a` | partial (runtime `match`, creation not matched) |
| 1inch AggregationRouterV6 | `0x111111125421cA6dc452d289314280a0f8842A65` | `contracts/networks/AggregationRouterV6.mainnet.sol:AggregationRouterV6` | `0.8.23+commit.f704f362` | exact |
| Sky UsdsPsmWrapper | `0xA188EEC8F81263234dA3622A406892F3D630f98c` | `src/UsdsPsmWrapper.sol:UsdsPsmWrapper` | `0.8.21+commit.d9974bed` | exact |
| Safe MultiSendCallOnly v1.3.0 | `0x40A2aCCbd92BCA938b02010E17A5b8929b49130D` | `contracts/libraries/MultiSendCallOnly.sol:MultiSendCallOnly` | `0.7.6+commit.7338295f` | exact |
| Safe singleton v1.3.0 | `0xd9Db270c1B5E3Bd161E8c8503c55cEABeE709552` | `contracts/GnosisSafe.sol:GnosisSafe` | `0.7.6+commit.7338295f` | exact |
| Safe singleton v1.4.1 | `0x41675C099F32341bf84BFc5382aF534df5C7461a` | `contracts/Safe.sol:Safe` | `0.7.6+commit.7338295f` | exact |

Source for each: `https://repo.sourcify.dev/1/<address>`. Network: Ethereum mainnet.

"Partial" means Sourcify matched the deployed runtime bytecode with different metadata. The source and ABI are the deployed ones. The metadata hash differs.

Read on chain at block 26515865:

- `GeneralAdapter1.BUNDLER3()` returns `0x6566194141eefa99Af43Bb5Aa71460Ca2Dc90245`.
- `UsdsPsmWrapper.gem()` returns `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`, `usds()` returns `0xdC035D45d973E3EC169d2276DDab16f1e407384F`, and `to18ConversionFactor()` returns `1000000000000`. They are immutables.

## Supported functions

| Contract | Selector | Signature |
| --- | --- | --- |
| Bundler3 | `0x374f435d` | `multicall((address,bytes,uint256,bool,bytes32)[])` |
| Bundler3 | `0x803a7fba` | `reenter((address,bytes,uint256,bool,bytes32)[])` |
| GeneralAdapter1 | `0xe2975912` | `morphoFlashLoan(address,uint256,bytes)` |
| GeneralAdapter1 | `0x3790767d` | `erc20Transfer(address,address,uint256)` |
| GeneralAdapter1 | `0xd96ca0b9` | `erc20TransferFrom(address,address,uint256)` |
| AggregationRouterV6 | `0x9fda64bd` | `fillOrder((uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256),bytes32,bytes32,uint256,uint256)` |
| AggregationRouterV6 | `0xcc713a04` | `fillContractOrder((uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256),bytes,uint256,uint256)` |
| UsdsPsmWrapper | `0x95991276` | `sellGem(address,uint256)` |
| UsdsPsmWrapper | `0x8d7ef9bb` | `buyGem(address,uint256)` |
| Safe (any address) | `0x6a761202` | `execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)` |
| MultiSendCallOnly | `0x8d80ff0a` | `multiSend(bytes)` |
| ERC-20 (inside a tree) | `0x095ea7b3`, `0xa9059cbb`, `0x23b872dd` | `approve`, `transfer`, `transferFrom` |

Any other GeneralAdapter1, AggregationRouterV6 or UsdsPsmWrapper selector inside a tree renders as not decoded, high risk. At the top level, the AggregationRouterV6 and UsdsPsmWrapper decoders do not claim other selectors, so those keep the Safe API decoding.

### Struct layouts

`IBundler3.sol`:

```solidity
struct Call {
    address to;
    bytes data;
    uint256 value;
    bool skipRevert;
    bytes32 callbackHash;
}
```

`IOrderMixin.Order`. `Address`, `MakerTraits` and `TakerTraits` are user-defined value types over `uint256`, so every field encodes as `uint256`. The router reads an `Address` as its low 160 bits.

```solidity
struct Order {
    uint256 salt;
    Address maker;
    Address receiver;
    Address makerAsset;
    Address takerAsset;
    uint256 makingAmount;
    uint256 takingAmount;
    MakerTraits makerTraits;
}
```

## The call tree

Each call is one `DecodedFunction` node. A node carries:

- `title`: short sentences built only from the call's decoded arguments, for example "GeneralAdapter1 borrows 100,000 USDC from Morpho as a flash loan. The 3 steps below execute before the flash loan is repaid.";
- `location`: a short label for the card, for example "Flash loan step 2" or "Embedded Safe transaction, call 4". The renderers show the nesting by indentation;
- `rows`: labeled values in readable units with token symbols, and every address in full;
- `detailRows`: labeled values a signer does not act on, shown only in the details;
- `hashes`: hashes, each shown on its own labeled line;
- `warnings` and `riskLevel`;
- `children`: the calls it makes;
- `target`, `rawCalldata`, `callFields`, `parameters` and `explanation`, shown under Details.

`path` is an internal position of numbers only, for example `1.2.1`. It is never shown.

The dispatcher picks a decoder per call in this order:

1. selector `0x6a761202`: an embedded Safe `execTransaction`, on any target;
2. the target is Bundler3, GeneralAdapter1, AggregationRouterV6 or the UsdsPsmWrapper;
3. a decoder in the global registry for the target;
4. an ERC-20 `approve`, `transfer` or `transferFrom` selector;
5. otherwise not decoded, high risk, with the target, selector and full calldata.

Every node is re-encoded and byte-compared against its own calldata. Trailing bytes add `trailingCalldata`, a warning and at least medium risk. A mismatch is high risk. A flash-loan callback is decoded as `abi.encode(Call[])` and re-encoded the same way. A MultiSend batch is re-packed entry by entry and compared with the packed bytes. A high-risk child makes its parent high risk.

## Semantics read from source

- **`Bundler3.multicall`** records `msg.sender` as the initiator, then calls each `Call`. A `Call` with `skipRevert` true lets the bundle continue when it reverts.
- **`callbackHash`.** Before each call, Bundler3 sets `reenterHash = keccak256(bytes20(to) ++ callbackHash)`. `reenter` requires `reenterHash == keccak256(bytes20(msg.sender) ++ keccak256(msg.data[4:]))`. `GeneralAdapter1.reenterBundler3` calls `reenter` with `bytes.concat(selector, data)`, so `msg.data[4:]` is the callback bytes exactly. A Call that takes a flash loan carries `callbackHash == keccak256(callback)`, or the re-entry reverts.
- **`morphoFlashLoan(token, assets, data)`** approves Morpho for the token and calls `MORPHO.flashLoan`. Morpho sends `assets` to the adapter, calls `onMorphoFlashLoan`, which re-enters Bundler3 with `data`, then pulls `assets` back from the adapter.
- **`erc20Transfer(token, receiver, amount)`** sends from the adapter's balance. **`erc20TransferFrom(token, receiver, amount)`** pulls from the initiator with the initiator's allowance to the adapter. With `type(uint256).max`, `erc20Transfer` moves the adapter's whole balance, and `erc20TransferFrom` moves the initiator's whole balance, `balanceOf(initiator)`. The title of a `type(uint256).max` transfer says whose balance it is.
- **`fillOrder` and `fillContractOrder`.** The sender is the taker. With `takerTraits` bit 255 clear, `amount` is the taking amount, what the taker gives, and the threshold (bits 0 to 183) is the minimum making amount, what the taker receives. With bit 255 set, `amount` is the making amount and the threshold is the maximum taking amount (`OrderMixin._fill`).
- **`makerTraits`** (`MakerTraitsLib`): bit 255 no partial fills, bit 254 allow multiple fills, bit 252 pre-interaction, bit 251 post-interaction, bit 250 epoch manager check, bit 249 has extension, bit 248 Permit2, bit 247 unwrap WETH, bits 160 to 199 series, bits 120 to 159 nonce or epoch, bits 80 to 119 expiry, bits 0 to 79 the allowed sender's low 80 bits.
- **Order hash.** `OrderLib.hash` hashes the typehash and the eight order words, then applies the EIP-712 domain `EIP712("1inch Aggregation Router", "6")`. `fillOrder` recovers a compact signature `(r, vs)`. `fillContractOrder` calls EIP-1271 `isValidSignature(bytes32,bytes)` on the maker.
- **`UsdsPsmWrapper.sellGem(usr, gemAmt)`** pulls `gemAmt` of the gem from the sender and sends `gemAmt × to18ConversionFactor` USDS to `usr`, less the PSM `tin` fee.
- **Safe `execTransaction`** encodes the transaction data with the current nonce, increments the nonce, then checks signatures over the hash. A Safe transaction that calls the same Safe's `execTransaction` therefore runs the inner one at the outer nonce plus 1.

## What each decoder shows

The text follows one register:

- Each sentence names its subject: "The Safe", "Morpho Bundler3", "GeneralAdapter1", "Morpho" or "The 1inch router". The subject of a call is the account that sends it.
- Each sentence states one action with a fixed verb: transfers, approves, sets the allowance, borrows, repays, sells, buys, locks, withdraws, claims, calls, executes or fills.
- An amount is a number with thousands separators and the token symbol. A limit says "exactly", "at most" or "at least". A sentence does not state an amount that the call's arguments do not contain.
- On a 1inch card, the UI shows "Not in your address book" next to a "Signed by" address that has no address-book label.
- The defined terms are "Safe", "embedded Safe transaction", "flash loan", "step" (a Bundler3 entry) and "call" (a MultiSend entry).
- A sentence does not carry a hex address. A sentence names an account as "the Safe", by its registry name, or as "the address in the X row". Each address is in full in a row, where the renderers show its address-book result.

- **Bundler3** `multicall` and `reenter`: "The Safe calls Morpho Bundler3 with 3 steps. Morpho Bundler3 executes the steps in order." For each step, `skipRevert` true and a non-zero ETH value are rows.
- **GeneralAdapter1** `morphoFlashLoan`: "GeneralAdapter1 borrows 100,000 USDC from Morpho as a flash loan. The 3 steps below execute before the flash loan is repaid." Rows: Token and Lender. The decoder compares the step's `callbackHash` with `keccak256(callback)` and does not show either hash. A mismatch is a high warning. `erc20Transfer`: "GeneralAdapter1 transfers 100,000 USDC to the Safe." `erc20TransferFrom`: "GeneralAdapter1 transfers 100,000 USDC from the Safe to GeneralAdapter1." A transfer into GeneralAdapter1 inside a flash loan's steps, of that loan's token, adds "The transfer funds the flash loan repayment." The decoder does not compare amounts.
- **Embedded Safe `execTransaction`** on the Safe: "The Safe executes an embedded Safe transaction at nonce 41, with 2 calls and its signatures." Without signatures, a second sentence states that the embedded Safe transaction does not include signatures. Rows: the batch contract, a non-zero ETH value, a delegatecall operation and the gas refund fields when any is set. The operation, a zero ETH value and an empty gas refund are in the details. On another target, the title says that the target is not the Safe, and the target is a row.
- **AggregationRouterV6** `fillOrder` and `fillContractOrder`: "The Safe fills a 1inch limit order. The Safe gives at most 250,500 DAI and receives at least 250,000 USDC per 250,500 DAI." The amount is the call's fill amount, an upper bound. The rate is the call's threshold per that amount. With takerTraits bit 255 set, the title reads "receives at most" and "gives at most … per …". Rows: Signed by, the upper bound, Minimum rate or Maximum rate, Expires (for example "1 Jan 2030, 00:00 UTC"), Allowed taker, and any extension, pre-interaction, post-interaction, Permit2, unwrap WETH, epoch check or fill option that is set. The whole-order amounts, partial and multiple fills and the flags that are off are in the details. The maker's signature is recovered with `typed-data.ts`; see below.
- **UsdsPsmWrapper** `sellGem` and `buyGem`: "The Safe sells 75,000 USDC to the Sky Peg Stability Module (PSM) for USDS." Rows: where the tokens come from and where they go. The USDS amount is not in the arguments and is not stated.
- **ERC-20** `approve`, `transfer` and `transferFrom`: "The Safe approves UsdsPsmWrapper to spend at most 75,000 USDC.", "The Safe sets the USDS allowance of LockstakeEngine to 0." and "The Safe transfers 1 DAI to the address in the To row." Rows: the spender or the sender and recipient, and the built-in description of the spender or recipient, in the form "Name: what it is". The decoder treats every spender and recipient the same way.
- **LockstakeEngine**: "The Safe repays the full debt of LockstakeEngine position 0." and "The Safe claims the staking rewards of LockstakeEngine position 0." Rows: Owner, Farm, Recipient, and where USDS or SKY comes from. `open`, `selectVoteDelegate` and `selectFarm`: "The Safe opens LockstakeEngine position 7.", "The Safe selects a vote delegate for LockstakeEngine position 7." and "The Safe selects a staking farm for LockstakeEngine position 7.", with Owner, Position and Vote delegate or Farm rows. A LockstakeEngine function without a title shows its explanation and parameters. `hope` and `nope`: "The Safe gives Morpho Bundler3 permission to manage LockstakeEngine position 7." and "The Safe removes the permission of Morpho Bundler3 to manage LockstakeEngine position 7." Rows: Owner, Position, Authorized. The details state the functions the permission covers, read from the verified source: `hope`, `nope`, `selectVoteDelegate`, `selectFarm`, `free`, `draw` and `getReward`.
- **MCD Jug** `drip(bytes32 ilk)` on `0x19c0976f590D67707E62397C87829d896Dc0f1F1`, the chainlog entry `MCD_JUG`: "The Safe updates the accrued stability fee of the ETH-A collateral type in the MCD Jug." The collateral type shows as its ASCII label. The full bytes32 is in the details. `drip` has no access control and does not change the fee rate. It does not carry a rating.

## Warnings

The decoders raise only warnings that apply to any use of these contracts:

- a call or batch that is not decoded, and malformed calldata, which does not re-encode to itself;
- a gas refund in an embedded Safe transaction: a non-zero `safeTxGas`, `baseGas` or `gasPrice`, or a non-zero `gasToken` or `refundReceiver`;
- a delegatecall to an untrusted target in an embedded Safe transaction;
- a delegatecall entry, to anything other than a known Safe library, in a batch run by the regular MultiSend (v1.3.0 `0xA238CBeb142c10Ef7Ad8442C6D1f9E89e07e7761`, `0x998739BFdAAdde7C933B942a68053933098f9EDa`; v1.4.1 `0x38869bf66a61cF6bDB996A6aE40D5853Fd43B526`) or by an unknown batch contract. Under MultiSendCallOnly the entry is stated as a fact: MultiSendCallOnly rejects delegatecall entries, so the transaction reverts. An invalid operation is also stated as a revert fact;
- a LockstakeEngine `hope`, unless a later entry of the same MultiSend batch is a `nope` on the same LockstakeEngine address with the same owner, index and usr. A failing entry reverts the whole batch, so the batch cannot skip that `nope`. A `nope` inside a Bundler3 step does not count, because a step with `skipRevert` can fail without a revert. A `hope` with its `nope` shows as a fact without a rating;
- a non-zero `callbackHash` on any step other than a GeneralAdapter1 `morphoFlashLoan` whose callback decodes and hashes to it. The steps of the re-entry are not in the transaction.

The verdict counts each decoded call with a finding of its own once. A finding is a warning or a failed check on that call. A risk level without one is not a finding, and the web UI shows a rating on a card only with a finding on that call or on a call inside it. A high finding ends the CLI output with "✗ High risk: N problems above. Do not sign until each problem is resolved." and shows the same red banner in the web UI. A medium finding gives "N warnings above. Review each warning before signing." Otherwise the CLI prints "No security risks detected".

## Typed-data signatures

`typed-data.ts` keeps a registry of EIP-712 formats. A format names its domain, types and primary type. A decoder that finds a signed message records the claim on its node, and `resolveTypedSignatures` recovers the signer with viem's `hashTypedData` and `recoverTypedDataAddress`. The result is a "Signed by" row with the full address, first on the card, and the recovered signer as an address parameter, so the address book check sees it. When the signer is not the maker, two more rows show the maker and state that the router rejects a first fill of the order. The router checks the signature only on a first fill. The message hash is computed for the recovery and is not shown.

The 1inch AggregationRouterV6 Order is the one registered format: domain `"1inch Aggregation Router"`, version `"6"`, the chain ID and the router address. `fillOrder`'s `(r, vs)` is rebuilt into a 65-byte signature. A `fillContractOrder` maker is a smart-contract wallet. A Signature row states that the tool does not verify that signature and asks the signer to confirm the maker address with the counterparty. A test checks that viem's order hash equals the router's `OrderLib.hash`.

## Embedded Safe transactions

`findEmbeddedSafeTransactions` reads the decoded `execTransaction` calls on the Safe the transaction belongs to, in execution order. The k-th runs at the outer nonce plus k. Its safeTxHash at that nonce is computed with the existing hash calculator. The finder also writes the nonce into the title of the card. The web UI shows the safeTxHash first on the page, with a copy button and the instruction to compare the hash with the recorded safeTxHash of the Safe transaction at that nonce. CLI `verify` prints the same. The tool does not compare the hash itself, and does not show the embedded domain and message hashes.

## Limitations

- A 1inch fill states an upper bound and a rate, not exact amounts. The router caps the fill at the order's remaining amount at execution, so the amounts actually transferred depend on that remaining amount.
- The decoders do not simulate the transaction. They describe the calldata.
- A signature from a smart-contract wallet is shown, not recovered.
