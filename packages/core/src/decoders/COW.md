# CoW Protocol GPv2Settlement decoder

Reference for `cow-settlement.ts`, the CoW Protocol order format in `typed-data.ts`, and the dispatch in `call-tree.ts`.

## Contracts

GPv2Settlement has the same address on each network the tool supports.

| Network | Address | Sourcify contract | Compiler | Match | Deployment transaction |
| --- | --- | --- | --- | --- | --- |
| Ethereum mainnet (1) | `0x9008D19f58AAbD9eD0D60971565AA8510560ab41` | `src/contracts/GPv2Settlement.sol:GPv2Settlement` | `0.7.6+commit.7338295f` | exact | `0xf49f90aa5a268c40001d1227b76bb4dd8247f18361fcad9fffd4a7a44f1320d3` |
| Base (8453) | `0x9008D19f58AAbD9eD0D60971565AA8510560ab41` | `src/contracts/GPv2Settlement.sol:GPv2Settlement` | `0.7.6+commit.7338295f` | partial (runtime match, metadata differs) | `0x00a3c4e2dc4241465208beeba27e90a9ce3159ad4f41581c4c3a1ef02d6e37cb` |
| Sepolia (11155111) | `0x9008D19f58AAbD9eD0D60971565AA8510560ab41` | `src/contracts/GPv2Settlement.sol:GPv2Settlement` | `0.7.6+commit.7338295f` | exact | `0x6bba22a00ffcff6bca79aced546e18d2a5a4f4e484a4e4dbafab13daf42f718d` |

Source for each: `https://sourcify.dev/server/v2/contract/<chainId>/0x9008D19f58AAbD9eD0D60971565AA8510560ab41?fields=all`. Read on 2026-12-16.

- The address and the deployment transaction on each chain match `networks.json` in `github.com/cowprotocol/contracts` (branch `main`).
- The Sepolia source is byte-identical to the mainnet source.
- The Base source differs from the mainnet source in formatting, comments and the pragma. `setPreSignature`, `invalidateOrder`, `GPv2Order` and the domain constants are the same. Base writes `type(uint256).max` where mainnet writes `uint256(-1)`. Both are the maximum uint256.
- `domainSeparator()` read on chain on 2026-12-16 equals the domain separator the decoder computes:

| Network | `domainSeparator()` |
| --- | --- |
| Ethereum mainnet | `0xc078f884a2676e1345748b1feace7b0abee5d00ecadb6e574dcdd109a63e8943` |
| Base | `0xd72ffa789b6fae41254d0b5a13e6e1e92ed947ec6a251edf1cf0b6c02c257b4b` |
| Sepolia | `0xdaee378bd0eb30ddf479272accf91761e697bc00e067a268f95f1d2732ed230b` |

## Supported functions

| Selector | Signature | Source (mainnet) |
| --- | --- | --- |
| `0xec6cb13f` | `setPreSignature(bytes,bool)` | `mixins/GPv2Signing.sol` lines 81 to 90 |
| `0x15337bc0` | `invalidateOrder(bytes)` | `GPv2Settlement.sol` lines 252 to 256 |

Inside a call tree, any other GPv2Settlement selector renders as not decoded, high risk. At the top level, the decoder does not claim other selectors, so they keep the Safe API decoding.

## Semantics read from source

Line numbers are from the mainnet source, under `src/contracts/`.

- **orderUid** (`libraries/GPv2Order.sol` lines 110, 180 to 214, 228 to 246). `UID_LENGTH` is 56. `extractOrderUidParams` requires `orderUid.length == 56`, or it reverts with "GPv2: invalid uid". Bytes 0 to 31 are the order digest. Bytes 32 to 51 are the owner. Bytes 52 to 55 are `validTo`, a uint32.
- **`setPreSignature(orderUid, signed)`** (`mixins/GPv2Signing.sol` lines 81 to 90). It requires the owner in the uid to equal `msg.sender`, or it reverts with "GPv2: cannot presign order". `signed = true` sets `preSignature[orderUid]` to `PRE_SIGNED`. `signed = false` sets it to 0.
- **Settlement of a presign order** (`mixins/GPv2Signing.sol` lines 308 to 329). `recoverPreSigner` rebuilds the uid from the order digest, the owner and `validTo`, and requires `preSignature[orderUid] == PRE_SIGNED`.
- **`invalidateOrder(orderUid)`** (`GPv2Settlement.sol` lines 252 to 256). It requires the owner in the uid to equal `msg.sender`, or it reverts with "GPv2: caller does not own order". It sets `filledAmount[orderUid]` to the maximum uint256. Every later trade of the order reverts: the SafeMath `add` overflows, or the fill check fails (lines 397 to 403 and 417 to 421). `setPreSignature` does not reset `filledAmount`.
- **Trade limits** (`GPv2Settlement.sol` lines 341 to 425).
  - `validTo >= block.timestamp`, or "GPv2: order expired" (line 353).
  - `sellAmount * sellPrice >= buyAmount * buyPrice`, or "GPv2: limit price not respected" (lines 372 to 376).
  - A fill-or-kill sell order sells exactly `sellAmount`. The buy amount follows from the clearing prices, at or above `buyAmount` by the limit price check.
  - A fill-or-kill buy order buys exactly `buyAmount`. The sell amount follows from the clearing prices, at or below `sellAmount` by the limit price check.
  - A partially fillable order fills a part. The total filled amount stays at or below `sellAmount` (sell) or `buyAmount` (buy). The limit price applies to each fill.
  - The fee is added to the executed sell amount (line 424). A partial fill pays the same share of `feeAmount`.
- **Receiver** (`libraries/GPv2Order.sol` lines 107, 117 to 127). `address(0)` means the owner receives.

## EIP-712 order digest

The CoW order is registered in `typed-data.ts` as format `cow-gpv2-order`. `cowOrderDigest` hashes through it with viem's `hashTypedData`.

**Domain** (`mixins/GPv2Signing.sol` lines 28 to 37 and 58 to 76):

```
EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)
name              = "Gnosis Protocol"
version           = "v2"
chainId           = chainid() of the network
verifyingContract = address(this), GPv2Settlement
```

**Order type** (`libraries/GPv2Order.sol` lines 11 to 48):

```
Order(address sellToken,address buyToken,address receiver,uint256 sellAmount,uint256 buyAmount,uint32 validTo,bytes32 appData,uint256 feeAmount,string kind,bool partiallyFillable,string sellTokenBalance,string buyTokenBalance)
```

- keccak256 of this string is `0xd5a25ba2e97094ad7d83dc28a6572da797d6b3e7fc6663bd93efb789fc17e489`, the `TYPE_HASH` constant (lines 47 to 48).
- The comment above `TYPE_HASH` in the mainnet source omits the commas after `bool partiallyFillable` and `string sellTokenBalance`. The constant is the hash of the string with the commas. The Base source comment has the commas.
- `kind`, `sellTokenBalance` and `buyTokenBalance` are `string` in the type and `bytes32` in the struct. The struct holds keccak256 of the string, which is how EIP-712 encodes a `string`:

| String | keccak256 | Constant |
| --- | --- | --- |
| `sell` | `0xf3b277728b3fee749481eb3e0b3b48980dbbab78658fc419025cb16eee346775` | `KIND_SELL`, line 58 |
| `buy` | `0x6ed88e868af0a1983e3886d5f3e95a2fafbd6c3450bc229e27342283dc429ccc` | `KIND_BUY`, line 68 |
| `erc20` | `0x5a28e9363bb942b639270062aa6bb295f434bcdfc42c97267bf003f272060dc9` | `BALANCE_ERC20`, line 78 |
| `external` | `0xabee3b73373acd583a130924aad6dc38cfdc44ba0555ba94ce2ff63980ea0632` | `BALANCE_EXTERNAL`, line 89 |
| `internal` | `0x4ac99ace14ee0a5ef932dc609df0943ab7ac16b7583634612f8dc35a4289a6ce` | `BALANCE_INTERNAL`, line 99 |

- `GPv2Order.hash` (lines 134 to 167) computes `keccak256("\x19\x01" || domainSeparator || structHash)`. That digest is bytes 0 to 31 of the uid.

### Real vector

A filled mainnet order, recomputed offline in `cow-settlement.test.ts`:

- uid `0xac14bb67f98e379d2702b027bb57b514543d5bca8be6ad955e6829d3e495c1b9f0e22ba1368f90e54dfd68b1442aa5aecdf6ce6a6b230b88`;
- owner `0xF0E22BA1368F90E54dFD68b1442AA5aecdf6CE6A`, validTo 1797458824;
- kind `buy`, buyToken `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE`, buyAmount 14000000000000000000, sellToken USDS `0xdC035D45d973E3EC169d2276DDab16f1e407384F`, sellAmount 22164395783927640925698, receiver the owner, feeAmount 0, appData `0xc888817a4505eb870b427ee209e1601a399c55e79d5ebe18c680b7bc9b3d02c2`, partiallyFillable false, both balances `erc20`.
- The recomputed digest is `0xac14bb67f98e379d2702b027bb57b514543d5bca8be6ad955e6829d3e495c1b9`, equal to the uid digest.
- The order carries the owner as its receiver, not `address(0)`. With `address(0)` the digest differs.

## The CoW API check

The order's tokens, amounts and receiver are not in the transaction. `resolveCowOrders` reads them from the CoW API and verifies them before it shows any of them.

1. `GET https://api.cow.fi/{mainnet|base|sepolia}/api/v1/orders/{uid}`, with the uid in full. The request times out after 10 seconds.
2. The response is parsed strictly. Addresses are 20-byte hex. Amounts are decimal integers below 2^256. `validTo` is a uint32. `appData` is 32-byte hex. `kind` is `sell` or `buy`. Each balance is `erc20`, `external` or `internal`. A null `receiver` is `address(0)`.
3. The decoder recomputes the digest from the parsed fields, with the network's chain ID and the called GPv2Settlement as the verifying contract.
4. The recomputed digest must equal the uid digest. The API `owner` and `validTo` must equal the uid's.

| Result | What the card shows | Rating |
| --- | --- | --- |
| All three match | The order: amounts, receiver, partially fillable, and the CoW Explorer URL. Details: the order digest, kind, tokens, app data, balances, fee 0. | none |
| Request failed, 404, non-2xx, network or CSP block, or not a valid order, on `setPreSignature(uid, true)` | "⚠️ The order terms are not in this transaction, and the CoW API did not return a matching order. Sign only after the order terms show here and you have reviewed them." The reason is in the details. | medium |
| The same, on `setPreSignature(uid, false)` or `invalidateOrder` | Order details row: "The order terms are not in this transaction. The CoW API did not return them." The reason is in the details. | none |
| A field does not match | "⚠️ The CoW API returned an order that does not match this orderUid. The order terms are not shown." The card does not show any field from the API order. The reason is in the details. | high |

- A pre-signature enables an order. Without verified terms, the signer has not seen what the order does. CoW Explorer reads the same CoW API, so it is not an independent check. The medium warning keeps the all-clear from printing.
- Removing a pre-signature and cancelling an order only reduce what an order can do, so they stay neutral.
- A call that reverts because the sender is not the owner does not get the medium warning.
- The CoW Explorer row stays on every card as a link to the order. It is not a substitute for the verified terms.

CoW Explorer URLs: `https://explorer.cow.fi/orders/{uid}`, `https://explorer.cow.fi/base/orders/{uid}`, `https://explorer.cow.fi/sepolia/orders/{uid}`.

## What each card shows

The title is one sentence, except for a call that reverts, which adds "The call reverts." Addresses are in rows.

| Call | Title |
| --- | --- |
| `setPreSignature(uid, true)`, verified, the Safe is the owner | "The Safe pre-signs a CoW Protocol order: it buys exactly 14 ETH and sells at most 22,164.395783927640925698 USDS." |
| `setPreSignature(uid, true)`, otherwise | "The Safe pre-signs a CoW Protocol order." |
| any call, the sender is not the owner | "The Safe calls setPreSignature for a CoW Protocol order owned by another address. The call reverts." (or invalidateOrder) |
| `setPreSignature(uid, false)` | "The Safe removes its pre-signature from a CoW Protocol order." |
| `invalidateOrder(uid)` | "The Safe cancels a CoW Protocol order. The cancellation is permanent." |

Amount wording, from the trade limits above:

| Order | Title clause | Rows |
| --- | --- | --- |
| sell, fill-or-kill | it sells exactly S and buys at least B | Sells exactly, Buys at least |
| buy, fill-or-kill | it buys exactly B and sells at most S | Buys exactly, Sells at most |
| sell, partially fillable | it sells at most S and buys at least B per S | Sells at most, Minimum rate |
| buy, partially fillable | it buys at most B and sells at most S per B | Buys at most, Maximum rate |

- A non-zero fee adds "plus a fee of F" to the sell side of the title, and a Fee row. A partially fillable order says "at most F".
- Amounts use the readable-amount helper with every digit. A token outside the built-in token list shows its raw amount, and its full address in the row.
- `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE` reads as "ETH" only as the buy token with an `erc20` buy token balance. GPv2Settlement transfers native ETH only there (`libraries/GPv2Transfer.sol` lines 51 to 54, 106 to 109 and 153 to 156; `libraries/GPv2Trade.sol` lines 119 to 123 allow only `erc20` or `internal` for the buy token balance). Anywhere else, the card shows the full address and a Settlement row: "GPv2Settlement does not settle this order, because it accepts the ETH address only as the buy token with an erc20 buy token balance." It is a fact, not a warning.
- Receiver: the owner's full address with "(the owner)" when the receiver is `address(0)` or the owner. Otherwise the receiver's full address, with its address-book result. The web UI shows "Not in your address book" beside a receiver other than the owner that has no address-book label. The CLI prints "(no label in the address book)".
- Partially fillable, when true: "yes. The amounts are limits." The rate row states the limit price.
- Valid until: the date in UTC. When the date has passed: "The date has passed. GPv2Settlement does not settle the order after this date."
- Owner: the full address from the uid.
- When the sender is not the owner: the title states that the call reverts. Source: `mixins/GPv2Signing.sol` line 82 and `GPv2Settlement.sol` line 253. It does not carry a rating.
- `invalidateOrder` is permanent. `GPv2Settlement.sol` line 255 sets `filledAmount[orderUid]` to the maximum uint256. Only `freeFilledAmountStorage` sets it back to 0 (lines 264 to 269 and 478 to 491), and only for an order whose `validTo` has passed. `settle` rejects such an order (line 353). Line numbers are for the Ethereum mainnet source. The Base source has the same logic.
- CoW Explorer: the full URL of the order, on every card with a 56-byte uid. The web UI shows it as a link.
- Order digest: bytes 0 to 31 of the uid, in the details. The CLI prints it with `--details`.
- The verified sell token, buy token and receiver are address parameters, so the address book check sees them.

An orderUid of any length other than 56 bytes is not decoded. It carries the not-decoded warning, high risk, and the tool does not call the CoW API.

The decoder does not judge the trade. It does not rate the price, the slippage or the receiver.

## Network access

- The web UI calls the CoW API from the browser. The request sends the orderUid to `api.cow.fi`. The orderUid holds the owner address.
- The CLI `verify` command calls the CoW API too, in API mode and in `--file` mode.
- The hosted address book serves the web UI with a Content Security Policy. Its `connect-src` must list `https://api.cow.fi`, or the browser blocks the request and the card shows the "did not return them" state. That header is in the sky-address-book repository, not in this one.

## Limitations

- The CoW API is the only source of the order fields. When it does not answer, the card does not show the tokens, the amounts or the receiver.
- The check proves that the API fields are the fields of the order the uid names. It does not prove that the order is still open, that it is not filled, or that a solver settles it.
- The decoder does not read chain state. It does not read `preSignature` or `filledAmount`.
- `validTo` is compared with the clock of the machine that runs the tool.
- The decoder covers GPv2Settlement on mainnet, Base and Sepolia only. ComposableCoW, TWAP orders, EIP-1271 orders and `settle` are not decoded.

## Test fixtures

`scripts/generate-cow-fixtures.ts` writes the synthetic examples. Each dev-mock fixture carries `cowOrders`, the CoW API answer the dev mock serves for its orderUid. The CLI files in `examples/` do not carry it.

| Nonce | Fixture | Case |
| --- | --- | --- |
| 19 | `cow-presign-sell` | sell order, USDC for USDS |
| 20 | `cow-presign-buy-eth` | buy order, ETH for USDS, another receiver |
| 21 | `cow-presign-partial` | partially fillable sell order |
| 22 | `cow-unsign` | removal of the nonce 19 pre-signature |
| 23 | `cow-invalidate` | cancellation of the nonce 20 order |
| 24 | `cow-not-found` | the CoW API answers 404 |
| 25 | `cow-mismatch` | the CoW API answer does not match the orderUid |
| 26 | `cow-owner-not-safe` | the owner is not the Safe |
| 27 | `cow-bad-uid-length` | an orderUid of 55 bytes |
