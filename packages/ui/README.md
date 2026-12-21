# @shield3/sky-safe-ui

Web interface for Safe transaction hash verification and security analysis.

## Development

```bash
pnpm install
pnpm --filter @shield3/sky-safe-ui dev
# Open http://localhost:5173
```

## Building

```bash
pnpm --filter @shield3/sky-safe-ui build
```

Outputs a static SPA to `dist/`.

## Deployment

### IPFS

```bash
pnpm --filter @shield3/sky-safe-ui build
ipfs add -r dist/
```

Or use [Fleek](https://fleek.co), [Pinata](https://pinata.cloud), or IPFS Desktop.

### Static Hosting

Upload the `dist/` folder to Vercel, Netlify, Cloudflare Pages, or any static file host.

No server or environment variables required - all API calls are made client-side.

## Simulated transactions (development only)

A decoder can only be reviewed against a transaction the app can load, and the app loads
transactions from the Safe Queue Service by Safe address and nonce. A contract that
has never been called from a Safe therefore has nothing to inspect, and its decoder cannot
be seen rendered.

`src/dev/mockSafeApi.ts` serves fabricated transactions for one sentinel Safe address so
decoder output can be reviewed before any real transaction exists.

Start the dev server and open a fixture by its nonce:

```
http://localhost:5173/#/safe/ethereum/0xfeEDfaCeFeEdFaceFEedFACefEEDFaCEfEeDfAce/tx/0
```

| Nonce | Fixture | Shows |
| ----- | ------- | ----- |
| 0 | `pas-increase` | A bare key resolving from its name alone, denominated in USDS |
| 1 | `pas-decrease` | The same key set lower, which PAS permits without a ceiling or a cooldown |
| 2 | `pas-unlimited-repin` | A key re-pinned unlimited: `type(uint256).max` with slope 0 |
| 3 | `pas-controller-action` | `callControllerAction` on the Grove PAU Controller: the inner `setMaxSlippage` call decodes as a child |
| 4 | `pas-aggregate-18dec` | `LIMIT_UNISWAP_V3_DEPOSIT` keyed by pool alone, metering a 1e18-normalised sum |
| 5 | `pas-pertoken-6dec` | The same key name keyed by token and pool, metering raw 6-decimal USDC |
| 6 | `pas-unresolved-key` | A key matching no known preimage: full bytes32, no scaled amount, high risk |
| 7 | `pas-unlimited-bad-slope` | `type(uint256).max` with a non-zero slope |
| 8 | `pau-usds-mint-basin-deposit` | PAU: mint USDS, then deposit it into the JTRSY Basin |
| 9 | `pau-basin-withdraw-psm-burn` | PAU: Basin withdraw, PSM swap, USDS burn — three facets in one batch |
| 10 | `pau-uniswap-v3-swap` | PAU: a Uniswap v3 swap, bounded by `maxTickDelta` rather than max slippage |
| 11 | `pau-uniswap-v3-add-liquidity` | PAU: `addLiquidity`, with its tick and amount tuples |
| 12 | `pau-uniswap-v3-remove-liquidity` | PAU: `removeLiquidity` by token id and liquidity |
| 13 | `lifecycle-delegate-proposal` | A proposal submitted by a delegate: the delegate is the proposer, the delegator owner is on a `delegate of` line |
| 14 | `lifecycle-delegate-no-owner` | The same, but the service recorded no owner: the delegate is still disclosed on a `proposed by a delegate` line |
| 28 | `spbeam-set` | SPBEAM `set` with three rates |
| 29 | `spbeam-set-duplicate` | SPBEAM `set` that sets one id twice |
| 30 | `spbeam-file-step` | SPBEAM `file` of the maximum step for one rate |
| 31 | `spbeam-file-tau` | SPBEAM `file` of tau, the minimum time between set calls |
| 32 | `spbeam-rely` | SPBEAM `rely` |
| 33 | `spbeam-kiss` | SPBEAM `kiss` |
| 34 | `stusds-set` | StUsdsRateSetter `set`: savings rate, stability fee, debt ceiling and supply cap |
| 35 | `stusds-file-max` | StUsdsRateSetter `file` of the maximum for STR |
| 36 | `stusds-file-bad` | StUsdsRateSetter `file` of bad to 1, which halts the module |
| 37 | `stusds-diss` | StUsdsRateSetter `diss` |
| 38 | `pas-close-limit` | A rate limit set to a maximum amount of 0 |
| 39 | `spbeam-rely-dirty` | SPBEAM `rely` whose address word has a non-zero high byte: the decoding is withheld |
| 40 | `spbeam-set-hash-mismatch` | The nonce 28 call with the safeTxHash of the same call at nonce 41: the hash mismatch state |
| 41 | `pas-controller-action-unknown` | `callControllerAction` on a controller that is not a PAU Controller: the inner call is not decoded |

The Paste a transaction page works on the sentinel Safe too:

```
http://localhost:5173/#/safe/ethereum/0xfeEDfaCeFeEdFaceFEedFACefEEDFaCEfEeDfAce/propose
```

The mock serves every fixture from the Safe Queue Service routes, in that service's record shape, so fixtures go through the same adapter as a real Safe. A fixture with a zero safeTxHash gets a placeholder equal to its nonce padded to 32 bytes. The mock reports on-chain nonce 13, so nonces 0 to 12 count as used and show as not executed, 13 to 41 count as queued, and the recommended nonce is 42. It answers the Safe Decoder Service for a fixture's own calldata with that fixture's `dataDecoded`, or with a `null` body when the fixture has none. Other calldata goes to the real Safe Decoder Service. To review the state where Safe's decoder does not answer, run `window.__safeApiMockDecoderFailure = 500` (or `429`) in the browser console. Every Safe Decoder Service request on a sentinel Safe page then fails with that status. Run `delete window.__safeApiMockDecoderFailure` and select Retry to answer again. Paste the JSON built from a fixture's fields to compare proposer mode with that fixture's transaction page.

Nonces 4 and 5 are worth opening back to back. They share a key name and differ by a factor
of 10^12.

Nonces 8 to 12 carry the real MultiSend payloads of five executed mainnet transactions from
Grove's allocator Safe `0x9187807e07112359C481870feB58f0c117a29179`, with the Safe address
replaced by the sentinel. They reach a PAU Controller through
`AdministeredAgent.batchCall`, so the facet call is four layers deep. See
`packages/core/src/decoders/PAU.md`.

Every such view carries a banner stating the data is simulated. Each fixture carries the
`safeTxHash` computed from its own fields, and the app recomputes it, so a fixture shows the
match state. Fixture 40 carries the hash of a different transaction to show the mismatch.
The five PAU fixtures carry the real payloads with the sentinel Safe, so their hash is the
one computed for the sentinel Safe, not the recorded on-chain one.

### Adding a fixture

1. Add an entry to `FIXTURES` in `src/dev/fixtures/generate.mjs`, giving it an unused nonce.
   The SPBEAM and StUsdsRateSetter fixtures come from
   `scripts/generate-rate-setter-fixtures.ts` instead, which also writes the CLI examples.
   An optional `extra` object on the entry is merged into the transaction body. It may set
   only `submissionDate`, `executionDate`, `proposer`, `proposedByDelegate`, and `executor`.
   Any other key throws, so a fixture cannot override a signed field or the computed
   `safeTxHash`.
2. Run `node packages/ui/src/dev/fixtures/generate.mjs`.
3. Open the new nonce. The fixture is picked up automatically; nothing else needs editing.

A fixture built from a real transaction is written by hand instead, because its calldata is
captured rather than constructed. The five PAU fixtures are of that kind and are not in
`FIXTURES`. Discovery is by nonce either way.

Fixtures follow the same shape as the files in `examples/`, so the CLI reads them too:

```bash
node packages/cli/dist/index.js verify --file packages/ui/src/dev/fixtures/pas-increase.json
```

### Why it cannot reach production

Nothing imports the mock statically. It is reached only through a dynamic `import()` inside
an `import.meta.env.DEV` branch in `src/main.tsx`, which Vite replaces with `false` in a
production build, so the module is never pulled into the graph and emits no chunk. The
install function also refuses to run outside a development build, and interception is scoped
to the one sentinel address, so every real Safe reaches the real service untouched.

To re-verify after changing any of this, build and confirm the marker is absent:

```bash
pnpm --filter @shield3/sky-safe-ui build
grep -c "SAFE_API_MOCK_FIXTURE" packages/ui/dist/assets/*.js   # must be 0
```

## Stack

- React 18 + Vite
- React Router v7
- TailwindCSS
- @shield3/sky-safe-core

## License

AGPL-3.0-only
