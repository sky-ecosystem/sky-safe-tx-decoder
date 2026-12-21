/**
 * Regenerates the fixture calldata in this directory.
 *
 * Run with:  node packages/ui/src/dev/fixtures/generate.mjs
 *
 * The rate-limit key values below were read from the Grove RateLimits contract
 * 0xE016Ae733A77Ba77E7907aAA749394Fc5e75C0e1 on Ethereum mainnet. They are real
 * keys with real values, wrapped in a fabricated Safe transaction so the
 * decoder's rendering can be inspected without a queued transaction.
 */

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

// viem is a dependency of the core package, not of the UI package, so resolve
// it from there rather than adding a UI dependency for a one-off script.
const require = createRequire(new URL('../../../../core/package.json', import.meta.url))
const { encodeAbiParameters, encodeFunctionData, getAddress, hashTypedData, parseAbi, parseAbiParameters } = require('viem')

const HERE = path.dirname(fileURLToPath(import.meta.url))

const ABI = parseAbi([
  'function setRateLimit(address rateLimits, bytes32 key, uint256 maxAmount, uint256 slope)',
  'function callControllerAction(address controller, bytes data)',
])

/** Sentinel Safe address. Not a real Safe, and cannot collide with one. */
const MOCK_SAFE = getAddress('0xfeedfacefeedfacefeedfacefeedfacefeedface')
const CONFIGURATOR = getAddress('0xb7E61Df6CAb0A51E9A5dab1A7DD3f942dDe5b929')
const RATE_LIMITS = getAddress('0xE016Ae733A77Ba77E7907aAA749394Fc5e75C0e1')
const CONTROLLER = getAddress('0xbf83F5974B932c7D842254042717D6A2706CE5eE')

/** Uniswap v3 AUSD/USDC, the pool of the Grove Uniswap v3 rate limits. */
const AUSD_USDC_POOL = getAddress('0xbAFeAd7c60Ea473758ED6c6021505E8BBd7e8E5d')

/** A fabricated controller address. It is not a PAU Controller and has no dispatch table. */
const UNKNOWN_CONTROLLER = getAddress('0xc0dec0dec0dec0dec0dec0dec0dec0dec0dec0de')

/**
 * Grove UniswapV3Facet.setMaxSlippage(pool, maxSlippage) as the Controller
 * receives it: call selector 0x140aad6a. 995e15 means the result must reach
 * 99.5% of the expected amount.
 */
const SET_MAX_SLIPPAGE = `0x140aad6a${encodeAbiParameters(parseAbiParameters('address, uint256'), [
  AUSD_USDC_POOL,
  995_000_000_000_000_000n,
]).slice(2)}`

/**
 * Fabricated owner and delegate, used by the delegated-proposal fixture. Not
 * real accounts. Checksummed by viem rather than written by hand.
 */
const MOCK_OWNER = getAddress('0xabbaabbaabbaabbaabbaabbaabbaabbaabbaabba')
const MOCK_DELEGATE = getAddress('0xde1e6a7ede1e6a7ede1e6a7ede1e6a7ede1e6a7e')

/**
 * The only keys a fixture's `extra` may set. These are service metadata about
 * who proposed and executed a transaction, and when. The signed fields and the
 * `safeTxHash` are deliberately not in this list: the hash is always computed
 * from the signed fields, and a fixture cannot override either.
 */
const ALLOWED_EXTRA_KEYS = [
  'submissionDate',
  'executionDate',
  'proposer',
  'proposedByDelegate',
  'executor',
]

/** Returns `extra` with every key checked against the allowlist. */
function checkedExtra(fixture) {
  const extra = fixture.extra || {}
  for (const key of Object.keys(extra)) {
    if (!ALLOWED_EXTRA_KEYS.includes(key)) {
      throw new Error(
        `Fixture "${fixture.name}" sets extra."${key}", which is not allowed. ` +
          `extra may only set: ${ALLOWED_EXTRA_KEYS.join(', ')}.`
      )
    }
  }
  return extra
}

const UINT256_MAX = (1n << 256n) - 1n

const ZERO = '0x0000000000000000000000000000000000000000'

/**
 * The EIP-712 safeTxHash of a fixture: Safe 1.3.0 on chain 1, a call to the
 * Configurator with value 0 and zero gas fields.
 */
function safeTxHash(data, nonce) {
  return hashTypedData({
    domain: { chainId: 1, verifyingContract: MOCK_SAFE },
    types: {
      SafeTx: [
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'data', type: 'bytes' },
        { name: 'operation', type: 'uint8' },
        { name: 'safeTxGas', type: 'uint256' },
        { name: 'baseGas', type: 'uint256' },
        { name: 'gasPrice', type: 'uint256' },
        { name: 'gasToken', type: 'address' },
        { name: 'refundReceiver', type: 'address' },
        { name: 'nonce', type: 'uint256' },
      ],
    },
    primaryType: 'SafeTx',
    message: {
      to: CONFIGURATOR,
      value: 0n,
      data,
      operation: 0,
      safeTxGas: 0n,
      baseGas: 0n,
      gasPrice: 0n,
      gasToken: ZERO,
      refundReceiver: ZERO,
      nonce: BigInt(nonce),
    },
  })
}

const setRateLimit = (key, maxAmount, slope) =>
  encodeFunctionData({
    abi: ABI,
    functionName: 'setRateLimit',
    args: [RATE_LIMITS, key, maxAmount, slope],
  })

const LIMIT_USDS_MINT =
  '0xcb0537d5e5dba65a8edbac12555995860e5b8e1b70996011edb1ca8173e56d3c'

/**
 * Nonces 0 to 3 are the four operations a cBEAM Safe is permitted to perform.
 * Nonces 4 and up exercise decoder behaviour that those four do not reach.
 *
 * Note that an increase and a decrease are the same selector with the same four
 * arguments. Nothing in the calldata distinguishes them: only the current
 * on-chain value does, and that is not in the transaction. The decoder
 * therefore reports the values and does not claim a direction.
 */
const FIXTURES = [
  {
    nonce: 0,
    name: 'pas-increase',
    description:
      'Operation 1 of 4: raise a rate limit. LIMIT_USDS_MINT from its current 5,000,000 USDS to 6,000,000 USDS, with the slope raised to match. Subject to the maxChange ceiling and the hop cooldown.',
    data: setRateLimit(LIMIT_USDS_MINT, 6_000_000_000_000_000_000_000_000n, 69_444_444_444_444_444_444n),
  },
  {
    nonce: 1,
    name: 'pas-decrease',
    description:
      'Operation 2 of 4: lower a rate limit, the de-risk path. LIMIT_USDS_MINT from its current 5,000,000 USDS down to 1,000,000 USDS. Identical calldata shape to nonce 0; only the values differ.',
    data: setRateLimit(LIMIT_USDS_MINT, 1_000_000_000_000_000_000_000_000n, 11_574_074_074_074_074_074n),
  },
  {
    nonce: 2,
    name: 'pas-unlimited-repin',
    description:
      'Operation 3 of 4: re-pin a key locked unlimited. LIMIT_BASIN_WITHDRAW scoped to USDC and the JTRSY Basin. The contract accepts only maxAmount = type(uint256).max with slope = 0 on such a key.',
    data: setRateLimit(
      '0xdfd7309f2f1b84a83ada77042d91e79a9cb3daf3ecd4c5335dede65b95c888f5',
      UINT256_MAX,
      0n
    ),
  },
  {
    nonce: 3,
    name: 'pas-controller-action',
    description:
      'Operation 4 of 4: run a staged controller action on the Grove PAU Controller. The inner call is UniswapV3Facet.setMaxSlippage on the Uniswap v3 AUSD/USDC pool, decoded through the PAU dispatch table.',
    data: encodeFunctionData({
      abi: ABI,
      functionName: 'callControllerAction',
      args: [CONTROLLER, SET_MAX_SLIPPAGE],
    }),
  },

  // --- Beyond the permitted four: decoder behaviour worth being able to see ---
  {
    nonce: 4,
    name: 'pas-aggregate-18dec',
    description:
      'LIMIT_UNISWAP_V3_DEPOSIT keyed by the pool alone. This arity meters a 1e18-normalised sum across both pool tokens.',
    data: setRateLimit(
      '0xd3384d5424cd179640223010fed859f38b86b26e5e0b9ee88b87321b98882f57',
      5_000_000_000_000_000_000_000_000n,
      0n
    ),
  },
  {
    nonce: 5,
    name: 'pas-pertoken-6dec',
    description:
      'LIMIT_UNISWAP_V3_DEPOSIT keyed by USDC and the same pool. Same key name as nonce 4, but this arity meters raw 6-decimal USDC. The two differ by a factor of 10^12.',
    data: setRateLimit(
      '0x71efb11b03476e40dcc1ade629d360114fcbf838d70a3211270f69414ba9a187',
      5_000_000_000_000n,
      0n
    ),
  },
  {
    nonce: 6,
    name: 'pas-unresolved-key',
    description:
      'A key that matches no known preimage. Shows the unresolved rendering: full bytes32, no scaled amount, high risk.',
    data: setRateLimit(`0x${'11'.repeat(32)}`, 1_000_000_000n, 100n),
  },
  {
    nonce: 7,
    name: 'pas-unlimited-bad-slope',
    description:
      'maxAmount is type(uint256).max and slope is not zero.',
    data: setRateLimit(LIMIT_USDS_MINT, UINT256_MAX, 1n),
  },
  {
    nonce: 38,
    name: 'pas-close-limit',
    description:
      'maxAmount is 0. LIMIT_USDS_MINT set to 0 with slope 0.',
    data: setRateLimit(LIMIT_USDS_MINT, 0n, 0n),
  },
  {
    nonce: 41,
    name: 'pas-controller-action-unknown',
    description:
      'A staged controller action on a controller address that is not a PAU Controller. The inner calldata is not decoded.',
    data: encodeFunctionData({
      abi: ABI,
      functionName: 'callControllerAction',
      args: [UNKNOWN_CONTROLLER, SET_MAX_SLIPPAGE],
    }),
  },

  // --- Lifecycle rendering, not decoder behaviour ---
  {
    nonce: 13,
    name: 'lifecycle-delegate-proposal',
    description:
      'A proposal submitted by a delegate. The Safe Transaction Service reports proposer as the delegator owner and proposedByDelegate as the address that submitted. The lifecycle log names the delegate as the proposer, with the owner on a "delegate of" line.',
    data: setRateLimit(LIMIT_USDS_MINT, 6_000_000_000_000_000_000_000_000n, 69_444_444_444_444_444_444n),
    // Extra service fields merged into the transaction body.
    extra: {
      submissionDate: '2026-09-01T12:00:00Z',
      proposer: MOCK_OWNER,
      proposedByDelegate: MOCK_DELEGATE,
    },
  },
  {
    nonce: 14,
    name: 'lifecycle-delegate-no-owner',
    description:
      'A proposal submitted by a delegate for which the service recorded no proposer. The delegate is still disclosed as a delegate, on a "proposed by a delegate" line, so it is not mistaken for an owner.',
    data: setRateLimit(LIMIT_USDS_MINT, 1_000_000_000_000_000_000_000_000n, 11_574_074_074_074_074_074n),
    extra: {
      submissionDate: '2026-09-02T12:00:00Z',
      proposer: null,
      proposedByDelegate: MOCK_DELEGATE,
    },
  },
]

for (const fixture of FIXTURES) {
  const body = {
    description: fixture.description,
    version: '1.3.0',
    transaction: {
      safe: MOCK_SAFE,
      to: CONFIGURATOR,
      value: '0',
      data: fixture.data,
      operation: 0,
      safeTxGas: '0',
      baseGas: '0',
      gasPrice: '0',
      gasToken: '0x0000000000000000000000000000000000000000',
      refundReceiver: '0x0000000000000000000000000000000000000000',
      nonce: String(fixture.nonce),
      // Computed from the fields above, as Safe 1.3.0 on chain 1 computes it.
      // The app recomputes it and shows the match state.
      safeTxHash: safeTxHash(fixture.data, fixture.nonce),
      isExecuted: false,
      isSuccessful: null,
      confirmations: [],
      dataDecoded: null,
      // Optional per-fixture service metadata, restricted to
      // ALLOWED_EXTRA_KEYS so a fixture cannot override a signed field or the
      // computed safeTxHash. Absent on most fixtures.
      ...checkedExtra(fixture),
    },
  }
  const file = path.join(HERE, `${fixture.name}.json`)
  fs.writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`)
  console.log(`nonce ${fixture.nonce}  ${fixture.name}.json`)
}
