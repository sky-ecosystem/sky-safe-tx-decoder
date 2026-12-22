# Changelog

All notable changes to this project are documented here.

## [0.7.3] — 2026-12-22

The home page lists every decoder the app registers. This release changes the web UI only. The npm packages stay at 0.7.2.

### Changed

- **The home page lists every registered decoder in plain words.** It adds CoW Protocol GPv2Settlement and MCD Jug. Each summary states what the transaction does in one or two sentences.

## [0.7.2] — 2026-12-21

SPBEAM, the stUSDS rate setter and the PAS Configurator decode in plain language. A PAS controller action to a PAU Controller decodes its inner call. Malformed calldata withholds the decoding, and a safeTxHash that differs from the Safe API leads the review.

### Changed

- **SPBEAM and the StUsdsRateSetter decode in plain language.** Each call has a one-sentence title and labeled rows. The raw values are in the details.
  - SPBEAM `set` reads "The Safe sets N Sky rates through SPBEAM." with one row per id, for example "SSR: 4.5% (450 bps)".
  - `file` with an id reads, for example, "The Safe sets the maximum step for SSR in SPBEAM to 50 bps." `file` of tau, bad, toc, maxLine and maxCap has a title in the same pattern. maxLine and maxCap show in USDS. A parameter the contract does not define has a row, for example "Parameter: maxLine is not a known SPBEAM parameter." A halt flag other than 0 or 1 has the row "Value: 2. A halt flag is 0 or 1."
  - `rely`, `deny`, `kiss` and `diss` state the change as a fact, with the address in an Address row.
  - StUsdsRateSetter `set` shows the savings rate and the stability fee in percent and basis points, and the debt ceiling and the supply cap in USDS.
  - The units are from the verified sources on Sourcify. The decoder comments cite the source lines.
  - Routine administration calls do not carry a warning or a rating. A SPBEAM `set` batch does not carry a warning either: a repeated id shows as two rows, and an empty batch reads "sets 0 Sky rates".
  - The decoders decode. They do not simulate. Titles, rows and warnings state what the calldata says. They do not predict what the contract does, such as a revert.
- **The PAS Configurator decodes in plain language.** `setRateLimit` reads, for example, "The Safe sets the PAS rate limit LIMIT_USDS_MINT to 1,000,000 USDS, refilling about 1,000,000 USDS per day." Rows hold what the limit governs, the scoped addresses and the RateLimits contract. The bytes32 key, the raw values, the exact slope per second and the BeamState reads are in the details.
  - `type(uint256).max` shows as unlimited, with any slope. The call does not carry a warning. The title states the unlimited limit.
  - With slope 0 and any other maximum amount, the title adds "The limit does not refill over time."
  - The refill per day carries "about" only when it is rounded.
  - A maximum amount of 0 states the limit of 0 in the title and does not carry a warning.
  - A key that does not resolve carries one high-risk warning. Its amounts stay raw.
  - `callControllerAction` reads "The Safe runs a staged action on the Grove PAU Controller." with Controller and Inner calldata rows. The action hash, the inner selector and the `isControllerActionEnabled` read are in the details.
  - When the controller is a PAU Controller with a frozen dispatch table, the inner call decodes as a child, "Inner call", through the PAU decoder: for example "The PAU Controller sets the max slippage of Uniswap v3 AUSD/USDC to …". It keeps its rows, details, warnings and re-encode check. The parent does not carry a warning. The web UI checks the inner selector in the same `getDispatches` read as other PAU calls: verified hides the frozen-table note, mismatch withholds the child, and unavailable shows the note. Core exports `decodePauControllerCall`, `pauControllerActionCall` and `pauControllerActionTargets`.
  - For any other controller, the inner call is not decoded, with one medium-risk warning: "Before signing, decode the inner calldata in the Inner calldata row."
  - Core exports `rateLimitAmountText`, `rateLimitPerDayText` and `rateLimitPerSecondText` in place of `formatRateLimitAmount` and `formatRateLimitSlope`. It does not export `radToWholeTokens`.
- **The re-encode and extra calldata warnings state facts, with the bytes in rows.** Malformed calldata, which is not a standard ABI encoding of its call, for example with non-zero bytes in the padding of an address word, reads "The calldata is malformed. This can be a sign of tampering. Do not sign this transaction." with Standard encoding and Raw calldata rows. Extra calldata reads "The calldata has N bytes after the decoded parameters. The signed hash includes them. Confirm the contract expects them." with an Extra calldata row. The web UI Sourcify mismatch and extra calldata blocks use the same wording.
  - Calldata that does not encode as a standard call reads "The calldata does not encode as a standard call. Verify the raw calldata by hand before signing." with the row "Error: The decoded parameters do not encode." The encoder's message is not shown, because it can quote the withheld values.
  - `trailingDataWarning` takes `{ extraBytes }` only and does not include the bytes. `ReencodeCheck` gains `rows`, which hold the bytes or the error.
  - `bpsToPercent` removes trailing zeros and groups thousands: 450 is "4.5%", not "4.50%".
  - A decoded call carries `reencodeFailure` when the check fails. The call tree and the PAU decoder read it to raise `generalWarnings`, instead of matching the warning text.
- **The web UI and the CLI show the labeled rows of a call without a plain title**, and its detail rows under the details, so extra calldata bytes always show in full. LockstakeEngine `multicall` is such a call.
- **A failed re-encode check withholds the decoding**, as a CoW order that does not match its orderUid and a PAU dispatch that does not match the chain already do. This covers a mismatch and a check that fails with an error. The call shows "Not decoded. The calldata is malformed.", the warning, and Function, Standard encoding and Raw calldata rows. The error case shows "Not decoded. The calldata does not encode as a standard call." and an Error row. A PAU inner call names its raw bytes Forwarded calldata. It does not show the decoded title, rows, details, parameters or nested calls. It is high risk and counts as a finding. A call with only trailing bytes keeps its decoding.
- **The PAU dispatch mismatch block shows each mismatched selector in labeled rows**: call selector, expected facet, expected delegate selector, expected function, on-chain facet and on-chain delegate selector. A selector that is no longer wired shows "None. The Controller does not wire this selector." Core exports `pauDispatchMismatchRows` in place of `describePauDispatchMismatch`.

### Added

- **The CLI verdict covers the safeTxHash check.** When the computed safeTxHash does not match the Safe API's or the file's, the verdict reads "✗ High risk: The safeTxHash does not match the Safe API. Do not sign this transaction." (or "the file"), and the all-clear does not print. Other problems and warnings follow in the same line.
- **Each warning shows once, on the call it belongs to.** The call tree does not copy a decoder's general warning onto the decoder's own call when a call inside it carries that warning. A malformed inner call counts once.
- **Extra bytes after the flash loan steps and after the calls of an embedded MultiSend are in rows.** The warnings read "The flash loan callback has N bytes after the flash loan steps. The signed hash includes them. Confirm the contract expects them." and "The multiSend calldata of the embedded Safe transaction has N bytes after its calls. …" A multiSend calldata that is not a standard encoding reads "The multiSend calldata of the embedded Safe transaction is malformed. Ask the proposer for the reason before signing."
- **The PAU Not decoded calls state facts and the signer's action.** A Controller without a frozen table: "Not decoded. The address in the Contract row does not have a frozen PAU dispatch table." A selector outside the table: "The selector in the Call selector row is not in the frozen dispatch table of this Controller. Before signing, read getDispatch on the Controller with that selector and decode the call against the facet it names.", with the frozen block in the details. A call without a selector, and arguments that do not decode: "Before signing, verify the raw calldata by hand.", with the decode error in the details.
- **The web UI top summary quotes each finding.** Each entry is the location, then the text of one warning, for example "Safe transaction: The key in the Key row does not match a known rate limit. Match it against the rate-limit key registry before signing." A call with several warnings gives one entry per warning. A call with a finding but no warning text falls back to its title. A PAU dispatch mismatch entry reads "The Controller dispatch does not match the frozen table. Do not sign this transaction." Core exports `ownWarnings`.
- **The web UI top summary reports a safeTxHash mismatch.** On a queued transaction whose computed safeTxHash differs from the Safe API's, the summary shows the high entry "The Safe API reports a different safeTxHash for this transaction. This can be a sign of tampering. Do not sign this transaction." It counts in the high total and shows when the decoding has no findings. The block under the safeTxHash in the hash section uses the same text, as a heading and two lines. The CLI prints the same text for the Safe API. For a file it prints "The safeTxHash in the file does not match this transaction." and "Do not sign this transaction."
- **Every dev mock fixture and CLI example carries the safeTxHash computed from its fields**, so each shows the match state. The generators compute it. Fixture 40, `spbeam-set-hash-mismatch`, carries the hash of the same call at nonce 41 to show the mismatch.
- Dev mock fixtures and CLI examples for SPBEAM (nonces 28 to 33 and 39) and the StUsdsRateSetter (nonces 34 to 37), written by `scripts/generate-rate-setter-fixtures.ts`. Fixture 39 is a SPBEAM `rely` whose decoding is withheld. Fixture 38 sets a PAS rate limit to a maximum amount of 0. Fixture 3 is a controller action whose inner call decodes through the PAU decoder. Fixture 41 is a controller action on a controller that is not a PAU Controller.

## [0.7.1] — 2026-12-21

The PAU decoder covers the CCTP, TransferAsset and NFAT prime facets and shows every call in plain sentences. CoW Protocol pre-signatures show their order terms when the order hash matches. The hardware wallet section lists the values in the order a device shows them. Every open dependency alert is fixed.

### Added

- **Decoding of CoW Protocol GPv2Settlement** `0x9008D19f58AAbD9eD0D60971565AA8510560ab41` on Ethereum mainnet, Base and Sepolia: `setPreSignature(bytes,bool)` and `invalidateOrder(bytes)`. Reference: `packages/core/src/decoders/COW.md`.
  - The orderUid is parsed strictly: the order digest, the owner and validTo. An orderUid of another length is not decoded, high risk.
  - The web UI and the CLI read the order from `https://api.cow.fi/{mainnet|base|sepolia}/api/v1/orders/{uid}`. The tool recomputes the EIP-712 order digest through the typed-data registry and compares it, the owner and validTo with the orderUid. Only a match shows the order: the amounts with exactly, at least or at most as the contract applies them, the receiver, partially fillable, and the app data and tokens in the details.
  - The full orderUid and the order digest are in the details.
  - A pre-signature whose order the CoW API does not return, or returns in a form that does not parse, is medium risk: the order terms are not in the transaction. A removal or a cancellation stays neutral. An API order that does not match the orderUid is high risk.
  - The ETH address reads as "ETH" only as the buy token with an erc20 buy token balance. Anywhere else, a row states that GPv2Settlement does not settle the order.
  - A receiver other than the owner without an address-book label shows "Not in your address book" in the web UI.
  - When the sender is not the order owner, the title states that the call reverts.
- **The CoW Protocol GPv2 Order is a typed-data format.** `typedDataDigest` hashes a message in a registered format.
- The development mock serves the CoW API order route for fixture orderUids. Fixtures 19 to 27 are CoW examples.
- **The PAU decoder covers the CCTP, TransferAsset and NFAT prime facets on Controller `0x24169Afb34fAe4D4356BC54Bd80319131e35ca38`.** The dispatch table is regenerated at block 26644079. It adds 20 call selectors from three integrations: `CCTP_FACET` on CCTPFacet `0xADf62692340e46EF90336f2e75ce3b37f1148873` (10), wired at block 26478415, and `TRANSFER_ASSET_FACET` on TransferAssetFacet `0x4DA7608C331b8f135df5b985018933780eCd089D` (3) and `NFAT_PRIME_FACET` on NFATPrimeFacet `0x74d139d6e730F29D62F2Acc6A3b59dF2f2d6D9A8` (7), wired at block 26594622. No existing entry changed. This resolves the drift reported in issues #19 and #23.
  - TransferAssetFacet `transfer` scales `amount` by the token in `asset` when that token is in the token registry.
  - CCTPFacet `transfer` scales `amount` as USDC and names the destination from Circle's CCTP domain list (https://developers.circle.com/cctp/supported-domains), for example "to Base (CCTP domain 6)". A domain not on the list shows as "CCTP domain N". It states the fee cap for the whole transfer, for example "That is at most 500 USDC for this transfer." The mint recipient is not in the call. A Recipient row tells the signer to read it with `getDomainParameters(6)` on the PAU Controller before signing, and a Read selector row holds that call selector.
  - CCTPFacet `setDomainParameters` names the domain the same way. When the high 12 bytes of `recipient` are zero, a "Mint recipient on Base" row shows the address in the low 20 bytes. Otherwise a row shows the bytes32 in full. An Effect row states that the call does not move funds. A Role row under the details names `DEFAULT_ADMIN_ROLE`.
  - NFATPrimeFacet `subscribe`, `withdraw` and `collect` state that each amount counts units of the facility gem token. `subscribe` shows every byte of its `data` payload in a "Data passed to the facility" row, or "empty". It does not decode the payload.
  - The other 14 new selectors are views and pure functions. They decode from the table with no special rendering.
  - The home page PAU card lists the three facets.

### Changed

- **The CLI prints the hashes in the order of the web UI and does not tell the signer to compare the safeTxHash with a hardware wallet.** Under "Compare with your device:" it prints the chain ID with the network name, the verifying contract (the full checksummed Safe address), the domain hash, marked "on some devices", and the message hash, each with one note line. The safeTxHash follows with its source: "✓ HASH VERIFIED: Matches the Safe API.", "Matches the safeTxHash in the file.", or "Compare with Safe's Hashes tab." for a file without a safeTxHash. A mismatch prints "✗ HASH MISMATCH: Does not match the Safe API.", the other safeTxHash in full, and "Do not sign this transaction." The CLI prints nested Safe hashes in the same order, with the same notes. The CLI omits the Chain ID line for a Safe at version 1.2.0 or older. One line, "If any value differs, do not sign.", ends the section. The README files and the core hash comments state what a hardware wallet shows: the chain ID and the Safe address, then the message hash, and on some devices the domain hash. They state that the safeTxHash is compared with Safe's Hashes tab.
- **The web UI Hardware Wallet Verification section lists the values in the order a device shows them, and shows how each one derives from the previous ones.** The order is chain ID with the network name, verifying contract (the Safe address, in full and checksummed), domain hash, message hash, safeTxHash. Every label and value box shares one left edge and one width, and every copy button sits at the right edge of its box. A band with a thin left rule spans the values to compare with the device. A lighter band inside it holds the chain ID and the verifying contract, and an arrow leads from it to the domain hash. An arrow leads from the device band to the safeTxHash. The Nested Safe hashes section shows the approveHash transaction's hashes in the same layout, with the nested Safe as the verifying contract. The domain hash is marked "On some devices". The safeTxHash reads "Compare with Safe's Hashes tab" in proposer mode and "Matches the Safe API" on a queued page when the hashes match. The chain ID row shows only for a Safe whose EIP-712 domain includes `chainId` (1.3.0 and later). Core exports `domainIncludesChainId(version)`, which `calculateDomainHash` uses. One line, "If any value differs, do not sign.", replaces the yellow Critical Step box. The hash mismatch block reads "The safeTxHash does not match the Safe API. Do not sign this transaction." and sits under the safeTxHash.
- **PAU decodings show in plain sentences, in the format of the call-tree decodings.** Each Controller call has a short label such as "Call 2" and one sentence built from its decoded arguments, for example "The PAU Controller sends 250,000 USDC from the ALMProxy to the address in the Destination row." A sentence does not carry a hex address. Each address is in full in a labeled row with its address-book result. The facet, both selectors, the integration id and a zero ETH value are under Details, with the signature, the raw parameters and the raw calldata. The facts of the former function notes are in the sentence or in rows, as short sentences. Reference: `packages/core/src/decoders/PAU.md`, Rendering rules.
  - A Controller call keeps its own warnings. The batch does not repeat them, so a finding counts once in the verdict. The batch takes the highest risk of its calls.
  - A call the tool cannot name shows "Not decoded", with the reason and the `getDispatch` read in its warning.
  - The web UI shows the PAU dispatch check above the card. The check covers the transaction's own call, each MultiSend entry, and each PAU call of an embedded Safe transaction, one level deep. It makes one `getDispatches` call per Controller for the whole transaction. A verified check does not show a banner. A mismatch withholds the decoding of that call, as before. The review summary counts a withheld decoding as one high entry. When the check is unavailable, a banner shows the frozen-table note. Its Details show the Controller, the frozen block and each call selector as rows.
  - Every PAU decoding carries the frozen-table note: "Function names are from the PAU routing table as of 16 Dec 2026." The date is the table date of the Controller. The CLI prints the note under the batch sentence, as a plain note. The web UI shows it on a card that the check does not cover. The verdict does not count it.
  - PSMFacet `swapUSDSToUSDC` states the USDS spent as an amount, for example "1,000,000 USDS". It is exactly `usdcAmount * 1e12`: the facet buys through the PSM with `buyGemNoFee`, and the PSM conversion factor is immutable.
  - A max slippage of 0 states which Controller operations revert: deposits for Aave, `addLiquidity` and `removeLiquidity` for Uniswap v3. An Applies to row states the scope of the setting.
  - `setMaxExchangeRate` states the stored rate in the title. A Stored rate row appears only when the call stores 0 or reverts. Its Role row is under the details.
  - The `getDispatches` call of the PAU dispatch check has a time limit of 10 seconds. When the RPC endpoint does not answer in that time, the check is unavailable and the banner shows the frozen-table note.

### Fixed

- **The CLI printed a repeated heading, a misplaced prefix and unneeded ratings around a decoding without plain sentences.** It printed the "Custom Decoder Analysis" heading twice for a MultiSend entry. It put the `[n]` prefix on the first line of a multi-line explanation only. It printed "Risk: medium" or "Risk: low" on a call without a finding. The CLI now prints the heading once and prefixes every line. It prints a rating only on a call with a warning or a failed check, or on a batch with such a call inside, as the call-tree view does.
- **Every PAU transaction showed one warning that was not a finding.** The web UI read "1 warning below" and showed no warning, because it hides the PAU frozen-table note after its live check passes. The CLI read "1 warning above" for that note alone. The verdict does not count the note now. The CLI prints it as a plain note, without the warning icon.

### Security

- **Dependency updates for every open Dependabot alert.** vite 7.3.8, react-router-dom 7.18.5, vitest 4.1.12, source-map-js 1.3.0, postcss-selector-parser 6.1.6 and semver 6.3.2. A pnpm override sets ws 8.23.0, because viem 2.54.2 pins ws 8.21.0.
- **Unused dependencies are removed:** zustand, eslint with its lint setup, and @types/inquirer. The lockfile goes from 591 to 464 packages.

## [0.7.0] — 2026-12-11

Transactions come from the Safe Queue Service and decodings from the Safe Decoder Service, with optional Safe API key support. New decoders show Morpho Bundler3 bundles, 1inch limit-order fills, the USDS PSM wrapper and MCD Jug as a call tree in plain sentences. The token list adds WBTC, cbBTC, PYUSD, GHO, USDe, sUSDe, MKR and sDAI.

### Changed

- **Every transaction read comes from the Safe Queue Service, `https://api.safe.global/queue`.** One service serves every chain. A request names the chain with the network's chain ID. The tool does not read transactions from the Safe Transaction Service.
  - The Safe page lists the Safe's 20 most recent transactions: `GET /api/v1/safes/{safe}/multisig-transactions?chainId={chainId}&nonceOrder=desc&limit=20`.
  - A lookup by nonce, in the CLI `verify` command and on the transaction page, reads the same list in pages of 100 and keeps the transactions at that nonce. The service does not filter by nonce. The lookup stops at the first page that goes below the nonce. A list out of nonce order is an error, because the early stop depends on the order. It reads at most 20 pages and names the limit when the nonce is further back.
  - A lookup by safeTxHash reads `GET /api/v1/multisig-transactions/{safeTxHash}`. A 404 means the transaction is not found.
  - The Paste a transaction page reads the queue: `GET /api/v1/multisig-transactions/queue?safes={safe}:{chainId}`, in pages of 100, up to five pages. A queue longer than 500 transactions is an error. The tool does not use a partial queue.
  - A transaction executed without a proposal is not in the Safe Queue Service, so the tool does not find it.
- **Decodings come from the Safe Decoder Service: `POST https://api.safe.global/decoder/api/v1/data-decoder` with `{data, to, chainId}`.** It replaces the Safe Transaction Service data decoder.
  - `to` is checksummed, because the service rejects one that is not. A call without a target sends `{data}` only, because the service requires `to` with `chainId`.
  - The service answers 404 for an unknown selector. That is no decoding, not a failure. Empty calldata is not sent.
  - The answer carries an `accuracy` field. The tool accepts it and re-encodes every decoding as before.
- **Each Safe Queue Service record is checked and converted to the record shape the tool reads.** `adaptQueueTransaction` in core does this.
  - The Safe Queue Service ignores a query parameter it does not know and returns 200 without that filter. Each record must have the requested Safe and chain, and the requested nonce or safeTxHash for a lookup. A mismatch is an error that names the full expected and the full received value. The Safe info must name the requested Safe.
  - Every address is checksummed. A null `to`, `gasToken` or `refundReceiver` becomes the zero address, which is the value the Safe hashes. The computed safeTxHash of the live nonce-520 transaction of Safe `0xf65475e74C1Ed6d004d5240b06E3088724dFDA5d` matches the safeTxHash the service reports.
  - `nonce`, `safeTxGas` and `baseGas` become numbers. A value above 2^53 - 1 is an error, because a number does not hold it exactly.
  - `proposedByDelegate` is `proposedBy` only when `proposedVia` is `DELEGATE`.
  - `confirmationsRequired` is the Safe's current threshold.
  - When the Safe Decoder Service does not answer, the transaction shows "Not decoded: Safe's decoder did not answer.", not the no-ABI state. A new optional field, `dataDecodedUnavailable`, holds the reason.
  - The record does not carry `executionDate`, `blockNumber`, the gas and fee fields, `trusted` or `signatures`. They are null or false. The tool does not read them in any check.
- **The transaction page reads the execution time from the network's RPC node.** For an executed transaction, or the one that used a replaced transaction's nonce, it calls `eth_getTransactionByHash` for the block number and `eth_getBlockByNumber` for the block time. While it loads, the timeline shows that it is loading. When the node does not answer, the timeline shows that the time is not available. The page does not wait for it. The Safe page list does not call the node, so an executed row there does not show a time. Core exports `fetchExecutionTime`.
- **The Safe page and the transaction page show the status against the Safe's current nonce.** A transaction not executed is "Pending" at or above the current nonce and "Not executed" below it. The timeline of a "Not executed" transaction ends with a row that says its nonce is used, when the list does not hold the transaction that used it. "Show pending only" keeps the pending ones. A row opens the transaction by its safeTxHash.
- **The Safe page list shows at once and decodes its rows after.** The decoder rate limits requests without an API key. The page sends one request at a time, once per distinct target and calldata, and updates each row as its answer arrives. A row that waits shows "decoding…". Leaving the page, or changing the Safe or network, stops the requests.
  - A failed read shows an error. An empty list shows that the Safe Queue Service returned zero transactions. The two stay distinct.
- **A transaction that is not pending shows its confirmation count alone, on the Safe page and the transaction page.** The CLI does this for an executed transaction. The current threshold can differ from the threshold at execution. A pending transaction shows the count and the current threshold.
- **The development mock serves the Safe Queue Service and Safe Decoder Service routes.** Fixtures come in the Safe Queue Service record shape. A fixture with a zero safeTxHash gets a placeholder equal to its nonce padded to 32 bytes.
- `DecodedFunction` has `title`, `location`, `rows`, `detailRows`, `hashes`, `callFields`, `children` and `typedSignature`. `isCallFullyDecoded` and the address extraction read `children` at every depth.
- Every built-in address description has the form "Name: what it is".
- Paste a transaction accepts a JSON object with keys that are not Safe transaction fields. The page does not read those keys and lists them under the input as "Not used: …", in input order. Every field except the nonce is still required, so a misspelled field is a missing field. A paste without a nonce leaves the nonce empty. The checks on the fields do not change.
- Under a plain-words card, a MultiSend entry does not show a zero value or a plain call operation. The card's details keep both.
- The CLI `Decoded Data` section points to the built-in decoding when a built-in decoder decodes the call. It prints "Not decoded" only when nothing decodes it. `Confirmations` uses a `-f` file's `threshold` when the record does not carry one. A `-f` file without a safeTxHash prints the computed hashes.

### Added

- **Safe API key.** With a key, every request to `https://api.safe.global` sends `Authorization: Bearer <key>`: the Safe Transaction Service, the Safe Queue Service and the Safe Decoder Service. The CLI reads the key from `SAFE_API_KEY`. The web UI has a Safe API key field in Settings, stored in localStorage on this device only and shown masked. A 401 or 403 says that the Safe API rejected the key or requires one. A 429 "Monthly quota exceeded" says that the quota for requests without a key is used up, and is not retried. The key does not appear in logs, URLs, error messages or exports.
- **Decoding of Morpho Bundler3 bundles to every level.** Bundler3 `0x6566194141eefa99Af43Bb5Aa71460Ca2Dc90245` `multicall` and `reenter` show each step in short sentences built from its decoded arguments, under a short label such as "Flash loan step 2". Each sentence names its subject. A sentence does not carry a hex address: each address is in full in a labeled row with its address-book result. Amounts show in readable units with token symbols. Raw parameters, the function signature and the raw calldata are under Details. Every call at every level is re-encoded and byte-compared. Reference: `packages/core/src/decoders/MORPHO-1INCH.md`.
  - Morpho GeneralAdapter1 `0x4A6c312ec70E8747a587EE860a0353cd42Be0aE0`: `morphoFlashLoan` decodes the steps that execute before the flash loan is repaid. `erc20Transfer` and `erc20TransferFrom` decode. Any other selector renders as not decoded, high risk.
  - A non-zero `callbackHash` on any call other than a GeneralAdapter1 flash loan whose callback decodes and hashes to it is high risk: the steps of the re-entry are not in the transaction.
  - A Safe `execTransaction` inside a decoded call decodes with its own calls. A gas refund in it is high risk. A delegatecall entry in its batch is high risk under the regular MultiSend or an unknown batch contract, and a plain revert fact under MultiSendCallOnly.
  - ERC-20 `approve`, `transfer` and `transferFrom` decode inside a call, and in each MultiSend entry, without a Safe API decoding.
- **The embedded Safe transaction's safeTxHash.** When the Safe transaction contains an embedded Safe transaction for the same Safe, the page shows its safeTxHash first, with a copy button and the instruction to compare the hash with the recorded safeTxHash of the Safe transaction at the nonce it executes at. CLI `verify` prints the same.
- **Decoding of 1inch AggregationRouterV6 limit-order fills.** `fillOrder` and `fillContractOrder` on `0x111111125421cA6dc452d289314280a0f8842A65` state the most the sender gives or receives and the rate it accepts, from the call's fill amount and threshold, with the signer, the expiry as a date, the allowed taker and any order flag that is set. The maker is recovered from the order signature and goes through the address book check.
- **Typed-data signatures.** A registry of EIP-712 formats, recovered with viem. The 1inch order is the one format registered.
- **Decoding of UsdsPsmWrapper `sellGem` and `buyGem`** on `0xA188EEC8F81263234dA3622A406892F3D630f98c`.
- **Decoding of MCD Jug `drip`** on `0x19c0976f590D67707E62397C87829d896Dc0f1F1`, with the collateral type as its label.
- **LockstakeEngine `hope` and `nope` in plain words**, with Owner, Position and Authorized rows. A `hope` is high risk unless a later entry of the same MultiSend batch is the matching `nope`.
- **One hash format on every page.** Every hash uses the hardware-wallet display with the ABC/abc toggle and a copy button that copies the full value. Every hash is on its own labeled line, in the web UI and the CLI.
- **The CLI verdict counts findings.** A high finding ends the output with "✗ High risk: N problems above. Do not sign until each problem is resolved." A medium finding ends it with "N warnings above. Review each warning before signing." "No security risks detected" prints only when neither exists. The web UI shows the same above the review. `--details` prints the raw parameters and calldata of every decoded call.
- Synthetic examples, one per decoder, for `verify -f`, Paste a transaction and the dev mock: a minimal flash-loan bundle (nonce 15), its embedded transaction (16), a 1inch fill (17) and a PSM sellGem call (18). `scripts/generate-flash-loan-fixtures.ts` writes them.
- **Drop a .json file onto the Transaction JSON box** on the Paste a transaction page. FileReader reads it on this device. The page reads its text exactly as a paste. A file whose name does not end in .json shows "The file is not a .json file."
- **A remote address book label shows how recently it changed.** The service can send `last_changed_at` on each entry. A label changed in the last 7 days shows "changed 3h ago" or "changed 2d ago", amber in the first 24 hours and muted after that. The exact time is in the tooltip. The note does not change the risk level and does not block anything. An invalid or future value is ignored for that entry only. Core exports `parseLastChangedAt`, `labelChangeNote` and `LABEL_CHANGE_NOTE_WINDOW_MS`.
- The token list adds WBTC, cbBTC (Ethereum and Base), PYUSD, GHO, USDe, sUSDe, MKR and sDAI, and the decimals of wstETH. Amounts of these tokens show in token units. Each address matches the Aave address book and its on-chain `symbol()` and `decimals()`.

### Security

- `react-router-dom` 7.18.3 (was 7.18.2). It fixes a slow regular expression in route matching (GitHub advisory for react-router before 7.18.3).

## [0.6.0] — 2026-10-19

A page to paste and check a transaction before it is proposed, decoding of the PSM and ERC-4626 facets and of `AdministeredAgent.call`, and a CLI that no longer prints an all-clear under a call it has not decoded and verified.

### Added

- **Paste a transaction to check it before it is proposed.** The Safe page links to it as "Paste a transaction". A proposer pastes the JSON tab from the Safe web app, or enters the ten fields, and gets the decoding, security warnings and hashes that signers get for the queued transaction. Both pages use one analysis function and one review component.
  - The input is checked strictly. An unknown or repeated key, a value shortened with `...` or `…`, whitespace inside hex, a mixed-case address with a bad EIP-55 checksum, odd-length data, a negative or non-decimal integer, and a JSON number too large to read exactly are rejected. A JSON paste must contain all ten keys. A paste that omits one, the nonce included, is rejected and names each missing key. Nothing is filled in for it. Invalid JSON is reported by line and column, and the message quotes none of the paste. Each message names the field. Nothing is analyzed until the input is valid.
  - The nonce starts at the one the Safe web app proposes: the larger of the Safe's on-chain nonce and the highest queued nonce plus one. This applies to the fields only. A JSON paste carries its own nonce. A nonce below the on-chain nonce shows that it is already used. A nonce that a queued transaction uses shows that the two compete, with a link to that nonce.
  - The Safe API decoding comes from the Safe Transaction Service data decoder, `POST /api/v1/data-decoder/`. An answer of no decoding leads to the Sourcify fallback and the no-ABI state, as on the queued page. The service answers 404 for a selector it has no ABI for, and that counts as no decoding, not as a failure.
  - When the data decoder does not answer and nothing else decodes a call, that call shows "Not decoded: Safe's decoder did not answer." with a Retry button, not the no-ABI state. This holds for the top-level call and for each MultiSend call. Retry asks the decoder again.
  - Status, confirmations, timeline, proposer, the same-nonce selector and the API hash comparison exist only for a queued transaction and are not shown. The hash section says once to compare the safeTxHash with the Hashes tab and the hardware wallet, and not to sign if they differ.
  - **Find in queue** looks up the computed safeTxHash in the Safe Transaction Service and opens the queued transaction, or says that it is not in the queue yet. The transaction page opens the transaction with that safeTxHash. When the list at that nonce does not hold it, the page looks it up by hash. When neither has it for this Safe and nonce, the page shows an error and no other transaction.
  - Nothing entered goes to the URL or to browser storage.
  - Core exports the parser (`parseSafeTxJson`, `readSafeTxJson`, `validateSafeTxFields`, `formatSafeTxJson`), the nonce checks (`recommendedProposalNonce`, `checkProposalNonce`) and three client calls (`decodeData`, `fetchTransactionByHash`, `fetchQueuedTransactions`), so the CLI can reuse them. `decodeData` returns `decoded`, `none` or `failed`, so a caller never reports a failed call as no decoding.
  - The development mock answers the data decoder for fixture calldata and reports on-chain nonce 13, so nonces 13 and 14 count as queued. `window.__safeApiMockDecoderFailure = 500` or `429` makes its data decoder fail.
- **The PAU decoder covers the PSM and ERC-4626 facets on Controller `0x24169Afb34fAe4D4356BC54Bd80319131e35ca38`.** The dispatch table is regenerated at block 26207731. It adds 20 call selectors from two integrations wired at block 26176894: `PSM_FACET` on PSMFacet `0xE4A5dAc768a310cc2316f258901b32E499653064` and `ERC4626_FACET` on ERC4626Facet `0x1dCA18608c89174181153E786778705b4A0E1a06`. No existing entry changed. This resolves the drift reported in issue #12.
  - `swapUSDSToUSDC` and `swapUSDCToUSDS` scale `usdcAmount` as USDC. A note on `swapUSDSToUSDC` states that the amount is the USDC received, not the USDS spent.
  - ERC-4626 `deposit`, `withdraw` and `redeem` state that parameter 0 is the vault, not the asset. Share amounts scale by the vault's decimals when the vault is in the token registry. Asset amounts stay unscaled, because the facet reads the asset from the vault at execution.
  - `setMaxExchangeRate` states the value it stores, `1e36 * maxExpectedAssets / shares`, in full. A `maxExpectedAssets` of 0 carries a warning: it blocks deposits into the vault and does not remove the cap.
  - The home page PAU card lists the ERC4626Facet and names the Controller each facet is wired on.

### Fixed

- **A queued transaction without calldata showed "Error: Uint8Array expected".** The Safe Transaction Service reports empty calldata as `data: null`, and the hash calculation threw on it. Every such transaction failed to load, an on-chain rejection included. Empty calldata is now hashed as `0x`, and the computed safeTxHash matches the one the service reports.
- **A PAU call sent through `AdministeredAgent.call` showed the Controller call as opaque bytes, with no risk reported.** The decoder handled `batchCall` (`0x4e120423`) only. Safe `0x3dE688267Cf099307aBdd85F64D8efe03D0b2b26` sends 7 of its 27 transactions through `call(address,bytes)` (`0x1b8b921d`): nonces 2, 3, 4 and 22 to 25, including every transaction that reaches the new facets. The tool used the Safe API's decoding of the outer `call`, which re-encodes exactly, and left the inner call undecoded. The CLI printed "No security risks detected" and the web UI showed no warning. `call` now decodes as a batch of one. A selector the frozen table does not hold, a Controller it has no table for, or a call with no selector renders as undecodable and high risk, as in a `batchCall`. The web UI checks the call selector against the chain like a `batchCall` entry.
- **A forwarded call that nothing decodes rendered as a verified decoding.** The "Not decoded" state fired only when no decoding existed at all. A Safe API or Sourcify decoding of a forwarder such as `call(address target, bytes data)` is correct for the outer call, so the forwarded calldata in `data` went unflagged. The same gap remains for any forwarder no custom decoder covers, for example an AdministeredAgent with the same bytecode at an unregistered address. Forwarded calldata now gets the amber "Not decoded" state, with the target, selector and complete calldata. This applies in the CLI and the web UI, at top level and in each MultiSend entry. It is skipped where a custom decoder decoded the call.
  - A `bytes` value of 4 bytes or more counts in a function that takes an address. A `bytes[]` element of 4 bytes or more counts in any function, which covers a self-multicall `multicall(bytes[])`.
  - There is no word-alignment rule. Solidity ignores calldata past the arguments it reads, so a call with one byte appended still executes. A 65-byte value is not exempt either, because a one-argument call padded to 65 bytes executes. A function such as `permit` with a `bytes signature` therefore gets the notice.
  - Values inside tuples and tuple arrays count, which covers Multicall3 `aggregate((address,bytes)[])`. Sourcify decodings keep tuple components for this.
- **The CLI printed "No security risks detected" under a call it had not decoded.** The security checks read the transaction's structure, not its decoded calls. The web UI prints no all-clear line, so it is unchanged. The CLI now prints that not every call is decoded and verified instead of the all-clear when any of these holds:
  - a call is not decoded, or forwards undecoded calldata;
  - a custom decoder rates the call or any of its nested calls high risk, as LockstakeEngine `multicall` does for an unknown nested selector;
  - a Safe API decoding fails the re-encode check, including the outer MultiSend decoding;
  - a call with no custom decoder has a Safe API decoding that could not be checked or has trailing data;
  - a custom decoder finds bytes past the decoded arguments of the call or of any nested call, including inside the Controller call that `AdministeredAgent.call` forwards. Decoders report this in a new `trailingCalldata` field on each decoded call;
  - the calldata does not parse as a MultiSend batch.
- **The CLI printed the warning sign twice on decoder warnings that already start with it.**
- **The LockstakeEngine decoder did not re-encode the calls it decoded.** A call with bytes appended rendered as an ordinary call. Each call and each `multicall` entry is now re-encoded and byte-compared. Trailing bytes add a warning and at least medium risk. A mismatch is high risk.

## [0.5.0] — 2026-10-05

A remote address book served from the tool's own origin, address book warnings that update whenever a label changes, and dependency upgrades that close the open Dependabot advisories.

### Added

- **A remote address book served next to the tool.** A deployment can serve address labels from a service on the tool's own origin. On load over `http` or `https`, the tool reads `/sky-safe-config.json` from its origin. A deployment that answers 404 for that file behaves as before, and a copy opened from a file never requests it. The build carries no configuration, so a hosted copy can be byte-identical to the release. Contract: `docs/address-book-api.md`.
  - The tool refuses a cross-origin address book URL before any request. It sends same-origin credentials only, so an authenticating proxy in front of the origin works with no token in the tool.
  - Nothing from the service is cached or written to browser storage. Each session fetches the book again.
  - Any failure clears every remote label, shows a red banner naming the cause, and shows every address without another label as unknown until a later fetch succeeds.
  - While the book loads, and after it fails, the Address Book section of the security warnings says that recipients are not checked against it.
  - A row that fails validation is skipped and counted. The rest of the list loads. Inactive entries are listed and carry a warning.
  - A CSV address book loaded alongside is merged by address. The service wins, and a differing label or status shows as a conflict on the address that names both sources. An inactive entry from the service shows the inactive warning instead.
  - An optional `addressBookPageUrl` in the config shows an "Open address book" link in the address book view and on Settings. A cross-origin value is dropped and does not affect the labels.
  - With a remote address book, the CSV address book slot is named for what it does: add addresses from a CSV file.

### Changed

- **Address badges render the address in EIP-55 checksum casing, with a copy control.** An address badge shows the label alone. It names its source only when two address books are loaded.
- **Settings is reordered:** Address book, CSV address book, My Safes, Decoding. On a copy served with a remote address book, the URL override sits behind a disclosure.
- **Cloudflare Pages answers 404 for an unknown path.** The hosted build adds a `404.html`, so Pages no longer serves the tool at every path. `/sky-safe-config.json` then answers 404, and the tool shows no red banner.

### Fixed

- **Loading a CSV address book while a transaction was open left the Address Book warnings empty.** The analysis ran before the new labels were registered. The warnings, and every address badge, now update whenever an address label changes.
- **A finding the daily checks could not file as an issue produced a passing run.** The PAU dispatch table check and the rate-limit key check read a failed issue search as "already reported", and issues are disabled on this repository, so a real finding notified nobody. Such a finding now fails one run and puts the issue title and body in the log, in an error annotation, and in the job summary; later runs show it as a warning until it changes or goes away. An unreachable RPC or Sourcify still exits 0 and reports nothing.

### Security

- **Dependencies upgraded to close open Dependabot advisories.** React Router and viem are the only upgraded packages in the web UI bundle. viem is also a runtime dependency of the published core and CLI packages, and it brings ws. The other packages are development and build tooling.
  - `react-router-dom` 7.17.0 to 7.18.2, which brings `react-router` 7.18.2: GHSA-chx6-hx7r-mcp5, GHSA-qwww-vcr4-c8h2, GHSA-wrjc-x8rr-h8h6, GHSA-h8fp-f39c-q6mh, GHSA-337j-9hxr-rhxg.
  - `vitest` 2.1.9 to 4.1.11, with `@vitest/mocker` 4.1.11: GHSA-5xrq-8626-4rwp, GHSA-82fw-gwwq-j7x9.
  - Vitest now runs on the same Vite as the UI. This removes the Vite 5.4.21 that Vitest 2.1.9 installed: GHSA-fx2h-pf6j-xcff, GHSA-v6wh-96g9-6wx3, GHSA-4w7w-66w2-5vf9.
  - `postcss` 8.5.15 to 8.5.23: GHSA-r28c-9q8g-f849, GHSA-fxqj-rqcc-2cmp.
  - `js-yaml` 4.2.0 to 4.3.2: GHSA-52cp-r559-cp3m, GHSA-5p4m-2wfm-xmqj, GHSA-2883-xcg3-v3hh.
  - `brace-expansion` 1.1.15 to 1.1.21: GHSA-3jxr-9vmj-r5cp, GHSA-mh99-v99m-4gvg, GHSA-rgw5-rvv9-x895.
  - `browserslist` 4.28.2 to 4.29.1, with `baseline-browser-mapping` 2.10.33 to 2.11.26: GHSA-73wf-gq98-2v4g, GHSA-c83g-rgw3-j3cx, GHSA-w5vr-8v7q-w6rv.
  - `postcss-selector-parser` 6.1.2 to 6.1.4: GHSA-w9m9-85wc-3x92.
  - `vite` 7.3.5 to 7.3.6. Vite 7.3.6 accepts esbuild `^0.27.0 || ^0.28.0`, so esbuild resolves to 0.28.2 for both Vite and `tsx` (from 0.27.7 and 0.28.0): GHSA-g7r4-m6w7-qqqr.
  - `viem` 2.52.2 to 2.54.2, which brings `ws` 8.21.0 in place of 8.20.1: GHSA-96hv-2xvq-fx4p. viem pins ws exactly, so the fix now reaches an npm install of `@shield3/sky-safe-core` or `@shield3/sky-safe-cli`.

## [0.4.2] — 2026-09-23

The home page now lists the PAU decoder.

### Fixed

- **The PAU decoder was missing from the home page.** The decoder has run
  since 0.4.0, but the list of protocol decoders on the home page, which is the
  only place a signer can check whether a contract is covered, did not name it.
  A signer whose allocator calls decoded had no way to tell that this was by
  design rather than by accident. The card names the two AdministeredAgents,
  the five facets and their state-changing functions, and the live
  verification step.

## [0.4.1] — 2026-09-09

One fix to the transaction lifecycle log, reported by a signer.

### Fixed

- **A transaction proposed through a delegate named the wrong proposer.** The
  lifecycle log showed the delegator owner on the "by" line and the delegate as
  plain text on a "via delegate" line. It now shows the delegate on the "by"
  line, with the delegator owner on a "delegate of" line below it, which matches
  what the Safe web app shows. The delegate renders through the address
  component, so it carries its address-book label. A delegate for which the
  service recorded no owner is disclosed on a "proposed by a delegate" line, so
  it is never read as an owner.

## [0.4.0] — 2026-09-02

Decoders for the Sky PAS Configurator and the Sky PAU diamond, nested Safe
hashes for owners that are themselves Safes, a re-encode check that no longer
conflates two different outcomes, and shorter warning copy throughout.

> **Read this before upgrading.** A call carrying extra bytes past its encoded
> arguments used to show a red "the parameters cannot be trusted, DO NOT SIGN"
> banner with the parameters withheld. It now shows the parameters, with an
> amber warning naming the extra bytes. The parameters were always correct in
> that case; the old banner said otherwise. See "Trailing calldata" below.
>
> `checkReencode` returns a structured result rather than `string[]`. This is a
> breaking change for anyone importing it from `@shield3/sky-safe-core`.

### Added

- **Sky PAU decoder.** A PAU Controller is a diamond: it routes a call selector
  to a facet through a dispatch table stored on chain, and replaces the selector
  with a different one in transit. The selectors a Safe signs appear in no
  published ABI, so every PAU allocator call rendered as undecodable.

  - Calls through `AdministeredAgent.batchCall` (`0x4e120423`) now decode. Each
    inner Controller call renders once: the executing facet function, the call
    selector and the delegate selector in full, the facet, the integration id,
    the decoded arguments, and the call's complete raw calldata behind a
    disclosure.
  - Function names come from a **frozen dispatch table** committed per
    Controller and generated by `scripts/generate-pau-dispatch.mjs` from
    `Controller.integrations()` and Sourcify facet ABIs. Tables ship for the two
    active Controllers. The tables are never edited by hand.
  - The web UI verifies the frozen entries live: one `eth_call` to
    `getDispatches(bytes4[])` for exactly the selectors in the transaction. A
    mismatch replaces the decoding with a refusal. An unreachable RPC decodes
    with a caveat naming the frozen block. A match renders nothing. The CLI
    decodes offline and always carries the caveat.
  - A daily workflow regenerates the live map, diffs it against the committed
    tables, and opens an issue on any difference — additive selectors are
    distinguished from remapped ones. It never commits. Requires `ETH_RPC_URL`
    in repository secrets.
  - `setMaxSlippage` renders the inverted reading: the value is the minimum
    acceptable fraction of expected output scaled to 1e18, and `0` disables the
    operations that read it — it does not mean zero tolerance.

  See `packages/core/src/decoders/PAU.md` for the dispatch mechanism, the
  frozen-table design, and the verification states.

- **Nested Safe hashes.** An owner that is itself a Safe cannot produce a
  signature. It approves by executing its own Safe transaction calling
  `approveHash(bytes32)` on the parent, so its signers verify the hashes of that
  transaction, not the parent's. The tool now computes them.

  - UI: a collapsed "Nested Safe hashes" expansion inside Hardware Wallet
    Verification. Opening it lists the owners of the Safe under review that are
    themselves Safes, each with its version, as clickable suggestions. Any other
    address can be typed instead.
  - The nonce prefills and stays editable, because a queued `approveHash` moves
    the next free nonce past the reported one. The version renders as a plain
    annotation, since it is a property of the deployed contract; a manual field
    appears only when it could not be fetched at all, so the calculation stays
    possible offline.
  - CLI: `--nested-safe-address`, `--nested-safe-nonce` and
    `--nested-safe-version` on `verify`. No extra network call is made.
  - The approved hash is always the `safeTxHash` this tool computed from the
    transaction fields, never the one the Safe API reported. While the two
    disagree, the nested hashes are withheld.

- **Safe state is read over JSON-RPC**, because the Safe Transaction Service
  rate-limits. Owners come from `getOwners()`, and a batched `VERSION()` probe
  per owner identifies which are Safes — two HTTP requests regardless of owner
  count, and none until the section is opened. A nested Safe's nonce and version
  come from `nonce()` and `VERSION()` in one further batched request. The Safe
  Transaction Service is the
  fallback for anything the node did not answer, and no new endpoint setting is
  introduced: this reuses the RPC already configured per network for proxy
  resolution. When the node is unreachable the suggestions do not render, and
  the manual path still works.

- **PAS Configurator decoder** (`0xb7E61Df6CAb0A51E9A5dab1A7DD3f942dDe5b929`,
  Ethereum mainnet), covering both of the contract's state-changing functions:
  `setRateLimit` and `callControllerAction`. The ABI is transcribed from the
  source verified on Sourcify — exact match on creation and runtime bytecode,
  `src/Configurator.sol:Configurator`, solc 0.8.24+commit.e11b9ed9, not a proxy.

  PAS rate-limit keys are keccak hashes rather than right-padded ASCII, so a
  raw decoding shows a signer 32 opaque bytes. The decoder resolves a key by
  recomputing its preimage and matching byte for byte, including the
  `abi.encode` composition used for operand-scoped keys. A key that does not
  match is reported as unresolved with its full `bytes32`, never guessed.

  - `maxAmount` and `slope` are scaled by the key's own denomination, which is
    not the target contract's. A key may also be denominated by one of its own
    operands, and the same key name may carry different scales at different
    arities.
  - `slope` is rendered per day as well as per second.
  - `type(uint256).max` renders as `UNLIMITED`.
  - `callControllerAction` surfaces `keccak256(data)`, the value BeamState
    authorises on. The inner calldata is not decoded, because no ABI for an
    arbitrary controller is trustworthy at that layer.
  - Direction and ceiling are not claimed. Both depend on the limit's current
    on-chain value, which is not in the calldata.

  Key names and their composition come from `sky-ecosystem/diamond-pau`. See
  `packages/core/src/decoders/PAS.md` for the key table, denominations, shapes,
  and scope.

- **`classifyReencode`** in `packages/core/src/utils/reencode.ts`, a single
  classifier used by all three re-encode sites: the Safe API path, the custom
  decoders, and the Sourcify fallback.

- **A daily check for unresolved rate-limit keys.** A scheduled workflow reads
  every `RateLimitDataSet` event a watched RateLimits contract has emitted, runs
  each key through the shipped resolver, and opens an issue per unresolved key.
  Deduplicated against existing issues; reports once per contract above ten
  findings; exits quietly on a missing secret or an unreachable RPC. Requires
  `ETH_RPC_URL` in repository secrets.

- **A development-only Safe API mock**, so a constructed transaction can be
  rendered in the web UI without a queued Safe transaction. Dev-only and absent
  from the production bundle. Fixtures are JSON files discovered by nonce; see
  `packages/ui/README.md`.

- **New entries in the Ethereum contract registry**: PAS Configurator, PAS
  BeamState (`0x1A1879E66547F90bfF87D45A5b0335950E019E02`), Grove RateLimits
  (`0xE016Ae733A77Ba77E7907aAA749394Fc5e75C0e1`), the JTRSY and BUIDL Grove
  Basins, the Uniswap v3 AUSD/USDC pool, and AUSD.

### Changed

- **Trailing calldata.** A re-encode check now distinguishes three outcomes
  rather than two: the decoded parameters reproduce the calldata exactly, they
  reproduce an exact prefix with bytes remaining, or they differ. The middle
  case leaves the parameters correct, so it is reported as extra calldata with
  the bytes shown, not as a decoding that cannot be trusted. `DO NOT SIGN` is
  reserved for a real mismatch.

  Appending bytes to calldata is always permitted, and an ABI decoder checks
  that calldata is long enough rather than exactly the right length, so SDKs use
  the tail for attribution tags. A contract that hashes its own calldata,
  forwards `msg.data`, or reads the tail deliberately does not ignore it, which
  is why this still warns.

- **Shorter warning copy.** The undecodable-state message dropped from three
  sentences to one plus an action. The trailing-calldata warning states the byte
  count, the bytes, and what to confirm; the mechanism sits behind a disclosure.

### Fixed

- **`DecodeVerificationStatus` gains `trailing-data`.** `verified` continues to
  mean an exact match at every site, so callers gating on that boolean keep
  their existing behaviour.

## [0.3.1] — 2026-08-12

Beacon proxy support, wider decoder coverage on Sourcify, and a changed default
for how token amounts are displayed.

> **Read this before upgrading.** Despite the patch version, this release
> **changes a default**. An ERC-20 amount that previously read `1000000` now
> reads `1` by default on a call to a known token. The raw integer is still
> shown, and it is still the value that matches the signed bytes — but the
> figure your eye lands on has changed. See "Amount scale" below.

### Added

- **Beacon proxies are followed.** The Sourcify fallback resolved only the
  EIP-1967 implementation slot. A beacon proxy leaves that slot empty and names
  a beacon which reports the implementation, so calls to one showed as
  undecodable even when the implementation was fully verified. Both layouts now
  resolve, and the provenance line names every contract trusted to produce the
  ABI — `Proxy → beacon 0x… → implementation 0x…`. Resolution is bounded to one
  hop and cannot loop.
- **The Sourcify badge links to the verified sources**, so the ABI behind a
  decoding can be inspected rather than taken on trust. It points at the
  implementation when a proxy was followed, since the proxy's sources do not
  contain the decoded function.
- **A pending state for calls awaiting a Sourcify answer.** Previously a call
  showed the verdict "Sourcify has no verified ABI for it either" while the
  lookup was still running. It now says it is still checking, per call, and the
  selector and full calldata stay on screen throughout.
- **All three protocol decoders are listed** on the home page and in the README.
  SPBEAM and StUsdsRateSetter shipped in 0.3.0 without ever being advertised.
- **The Sourcify fallback is documented**, including its trust assumptions.

### Changed

- **Amount scale.** On a call to a token in the built-in registry, the amount
  picker now starts on that token's decimals instead of `raw`. It applies only
  to `transfer`, `approve`, `increaseAllowance` and `decreaseAllowance`, only
  when the call target *is* the token, and only to that function's amount
  parameter matched by position. It never applies to a router or aggregator
  call, to `transferFrom`, or to any ERC-4626 vault function. Decimals are
  hardcoded and were each verified against the deployed contract's `decimals()`
  and `symbol()`; they are never read from the chain, so no RPC can change the
  number you read. The raw integer is unchanged and every scale remains
  selectable.
- **The call target is shown above the decoded parameters** on a direct call,
  matching how nested MultiSend calls and the raw view already read. The target
  is what gives an amount its meaning, so it now appears before the amount.
- **Trust assumptions are stated more precisely.** The re-encode check pins the
  bytes, not their interpretation. The previous wording implied a hostile ABI
  could only relabel a parameter name; it can also change the displayed function
  name and argument types at the cost of a cheap 4-byte selector collision,
  which can change a rendered value. Documented in the README and in the source.

### Fixed

- **An undecodable call could show a spinner instead of a warning, forever.** A
  transaction whose data is an empty `multiSend("")` left the tool waiting on a
  Sourcify lookup it never started, so the block telling a signer to verify the
  raw data against an independent source never appeared. Found by security
  review before release.
- **The competing-transaction selectors showed a truncated `safeTxHash`** — ten
  characters and an ellipsis, in both the web UI and the CLI prompt. That
  selector is how a signer tells two transactions on one nonce apart, and
  lookalike hashes differ in the middle. Both now show the full hash.
- **`sky-safe --version` reported `0.1.5`** regardless of the installed version.
  It now reads the real version, so it cannot drift again.
- **An unsupported `--network` pointed at `sky-safe networks`**, a command that
  was never registered. The error now lists the supported networks.

## [0.3.0] — 2026-08-05

New protocol decoders, a Sourcify decoding fallback with proxy resolution, a
transaction lifecycle timeline, and hardening of the decoded-data verification.

### Added

- **SPBEAM and StUsdsRateSetter decoders.** Human-readable decoding for two Sky
  rate-setting contracts the Safe Transaction Service does not decode. Rates
  show basis points and percentage; ilk identifiers show their ASCII label
  alongside the full `bytes32`. Each decoding is re-encoded and byte-compared
  against the raw calldata before it is shown.
- **Sourcify ABI fallback.** When the Safe API returns no decoded data, the tool
  fetches the contract's verified ABI from Sourcify and decodes with it,
  re-encode-verified before display. It **follows EIP-1967 proxies to their
  implementation**, so proxied calls (for example Aave `supply(...)`) decode
  rather than showing as undecodable. Controlled by a Settings toggle, on by
  default; turning it off makes no request to Sourcify.
- **Transaction lifecycle timeline.** The detail view shows when a transaction
  was proposed, each signature, and whether it was rejected, superseded, or
  executed — with the signer/executor for each and the local time zone. The
  transaction list shows a compact version of the same.
- **My Safes management.** Add, edit, and remove personal Safe shortcuts in
  Settings, with clearer CSV templates.

### Changed

- **Decoded-data verification is now three-state.** A proven mismatch between a
  decoding and the signed bytes is shown in red as a stop-signing signal; a
  decoding that could not be checked is shown separately in amber as "not
  verified", rather than both appearing the same. This stops a "could not
  check" state from reading like tampering.
- **Undecodable calls show their bytes.** A call that neither the Safe API, a
  built-in decoder, nor Sourcify can decode now shows the function selector and
  the full calldata, instead of an empty "Decoded" pane. This applies to the
  top-level call and to each nested MultiSend call.
- **The Safe API "fallback" label is treated as "not decoded".** When the Safe
  service cannot decode a call it returns `method: "fallback"`; the tool no
  longer re-encode-checks that as a real function (which produced a false
  mismatch on legitimate calls) and instead routes it to the undecodable view.
- **Decoded-data verification is hardened against malformed API responses.**
  Parameter types are validated one at a time and parameter names are never
  parsed, so a hostile `dataDecoded` cannot inject a parameter that is encoded
  but not displayed.

### Fixed

- A Safe address pasted or linked in non-checksummed form now loads, instead of
  failing with "failed to load". The address is normalised to its checksum
  before the Safe API is queried.
- The Decoded pane no longer shows a previous transaction's decoding when
  switching between two transactions that share a nonce.
- Array parameters (for example `uint256[]`) are no longer reported as a
  verification mismatch on transactions that are correct.
- The CLI now labels the `To` address with built-in contract tags (SPBEAM,
  LockstakeEngine, USDS, and others), which were previously never applied.
- Corrected the checksum of a pinned contract address.

[0.3.0]: https://github.com/0xShield3/sky-safe-tx-decoder/releases/tag/v0.3.0
