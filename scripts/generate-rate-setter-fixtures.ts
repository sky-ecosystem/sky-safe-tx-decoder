/**
 * Writes the synthetic examples for the SPBEAM and StUsdsRateSetter decoders:
 * dev-mock fixtures, and the same transactions as CLI and Paste-a-transaction
 * JSON.
 *
 * Run from the repository root:
 *
 *   pnpm --filter @shield3/sky-safe-cli exec tsx ../../scripts/generate-rate-setter-fixtures.ts
 *
 * Everything is synthetic: the dev mock's sentinel Safe, the addresses and the
 * values. The contract addresses and ABIs are the real ones.
 *
 * - spbeam-set, nonce 28: set with 3 ids;
 * - spbeam-set-duplicate, nonce 29: set with a repeated id;
 * - spbeam-file-step, nonce 30: file of the maximum step for SSR;
 * - spbeam-file-tau, nonce 31: file of tau;
 * - spbeam-rely, nonce 32: rely;
 * - spbeam-kiss, nonce 33: kiss;
 * - stusds-set, nonce 34: set;
 * - stusds-file-max, nonce 35: file of the maximum for STR;
 * - stusds-file-bad, nonce 36: file of bad to 1, which halts the module;
 * - stusds-diss, nonce 37: diss;
 * - spbeam-rely-dirty, nonce 39: SPBEAM rely whose address word has a
 *   non-zero high byte. The calldata is malformed, so the decoding is
 *   withheld;
 * - spbeam-set-hash-mismatch, nonce 40: the nonce 28 set, carrying the
 *   safeTxHash of the same call at nonce 41. It shows the hash mismatch. The
 *   hash belongs to no fixture, because the dev mock keys records by it.
 *
 * The dev-mock fixtures and the CLI files carry the safeTxHash computed from
 * their own fields, except spbeam-set-hash-mismatch.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeFunctionData, getAddress, parseAbi, stringToHex, type Address, type Hex } from 'viem'
import { calculateSafeTxHash } from '../packages/core/src/hash/calculator.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SENTINEL_SAFE = getAddress('0xfeedfacefeedfacefeedfacefeedfacefeedface')
/** Fabricated accounts, also used by the PAS fixtures. Not real accounts. */
const MOCK_OWNER = getAddress('0xabbaabbaabbaabbaabbaabbaabbaabbaabbaabba')
const MOCK_DELEGATE = getAddress('0xde1e6a7ede1e6a7ede1e6a7ede1e6a7ede1e6a7e')
const ZERO_ADDRESS: Address = '0x0000000000000000000000000000000000000000'

const SPBEAM: Address = '0x36B072ed8AFE665E3Aa6DaBa79Decbec63752b22'
const STUSDS_RATE_SETTER: Address = '0x30784615252B13E1DbE2bDf598627eaC297Bf4C5'

/** The functions both contracts share, and each contract's own set. */
const ABI = parseAbi([
  'function set((bytes32 id, uint256 bps)[] updates)',
  'function set(uint256 strBps, uint256 dutyBps, uint256 line, uint256 cap)',
  'function file(bytes32 what, uint256 data)',
  'function file(bytes32 id, bytes32 what, uint256 data)',
  'function rely(address usr)',
  'function kiss(address usr)',
  'function diss(address usr)',
])

const WAD = 10n ** 18n
const RAD = 10n ** 45n

/** A right-padded ASCII bytes32. */
const b32 = (text: string): Hex => stringToHex(text, { size: 32 })

interface Fields {
  to: Address
  value: string
  data: Hex
  operation: number
  safeTxGas: string
  baseGas: string
  gasPrice: string
  gasToken: Address
  refundReceiver: Address
  nonce: string
}

function call(to: Address, data: Hex, nonce: number): Fields {
  return {
    to,
    value: '0',
    data,
    operation: 0,
    safeTxGas: '0',
    baseGas: '0',
    gasPrice: '0',
    gasToken: ZERO_ADDRESS,
    refundReceiver: ZERO_ADDRESS,
    nonce: String(nonce),
  }
}

function write(relative: string, body: unknown): void {
  fs.writeFileSync(path.join(ROOT, relative), `${JSON.stringify(body, null, 2)}\n`)
  console.log(`wrote ${relative}`)
}

/**
 * Write one fixture three ways. Both transaction files carry the safeTxHash
 * computed from their own fields, unless `wrongHash` replaces it to show the
 * hash mismatch state.
 */
function emit(name: string, fields: Fields, description: string, wrongHash?: Hex): void {
  const safeTxHash = wrongHash ?? calculateSafeTxHash(1, SENTINEL_SAFE, fields, '1.3.0').safeTxHash
  const record = {
    safe: SENTINEL_SAFE,
    ...fields,
    isExecuted: false,
    isSuccessful: null,
    confirmations: [],
    dataDecoded: null,
  }
  write(`packages/ui/src/dev/fixtures/${name}.json`, {
    description,
    version: '1.3.0',
    transaction: { ...record, safeTxHash },
  })
  write(`examples/${name}.json`, {
    description,
    version: '1.3.0',
    transaction: { ...record, safeTxHash },
  })
  write(`examples/${name}.paste.json`, {
    to: fields.to,
    value: fields.value,
    data: fields.data,
    operation: fields.operation,
    baseGas: fields.baseGas,
    gasPrice: fields.gasPrice,
    gasToken: fields.gasToken,
    refundReceiver: fields.refundReceiver,
    nonce: Number(fields.nonce),
    safeTxGas: fields.safeTxGas,
  })
}

const encode = (functionName: 'set' | 'file' | 'rely' | 'kiss' | 'diss', args: readonly unknown[]): Hex =>
  encodeFunctionData({ abi: ABI, functionName, args } as never)

emit(
  'spbeam-set',
  call(SPBEAM, encode('set', [[{ id: b32('ETH-A'), bps: 625n }, { id: b32('SSR'), bps: 450n }, { id: b32('WSTETH-A'), bps: 700n }]]), 28),
  'Synthetic SPBEAM set, nonce 28: three rates, ETH-A, SSR and WSTETH-A.'
)
emit(
  'spbeam-set-duplicate',
  call(SPBEAM, encode('set', [[{ id: b32('ETH-A'), bps: 625n }, { id: b32('SSR'), bps: 450n }, { id: b32('SSR'), bps: 475n }]]), 29),
  'Synthetic SPBEAM set, nonce 29: a batch that sets SSR in two entries.'
)
emit(
  'spbeam-file-step',
  call(SPBEAM, encode('file', [b32('SSR'), b32('step'), 50n]), 30),
  'Synthetic SPBEAM file, nonce 30: the maximum step for SSR to 50 bps.'
)
emit(
  'spbeam-file-tau',
  call(SPBEAM, encode('file', [b32('tau'), 3600n]), 31),
  'Synthetic SPBEAM file, nonce 31: tau, the minimum time between set calls, to 3600 seconds.'
)
emit('spbeam-rely', call(SPBEAM, encode('rely', [MOCK_OWNER]), 32), 'Synthetic SPBEAM rely, nonce 32.')
emit('spbeam-kiss', call(SPBEAM, encode('kiss', [MOCK_DELEGATE]), 33), 'Synthetic SPBEAM kiss, nonce 33.')
emit(
  'stusds-set',
  call(STUSDS_RATE_SETTER, encode('set', [450n, 500n, 100_000_000n * RAD, 200_000_000n * WAD]), 34),
  'Synthetic StUsdsRateSetter set, nonce 34: savings rate 450 bps, stability fee 500 bps, debt ceiling 100,000,000 USDS, supply cap 200,000,000 USDS.'
)
emit(
  'stusds-file-max',
  call(STUSDS_RATE_SETTER, encode('file', [b32('STR'), b32('max'), 2000n]), 35),
  'Synthetic StUsdsRateSetter file, nonce 35: the maximum for STR to 2000 bps.'
)
emit(
  'stusds-file-bad',
  call(STUSDS_RATE_SETTER, encode('file', [b32('bad'), 1n]), 36),
  'Synthetic StUsdsRateSetter file, nonce 36: bad to 1, which halts the module.'
)
emit('stusds-diss', call(STUSDS_RATE_SETTER, encode('diss', [MOCK_DELEGATE]), 37), 'Synthetic StUsdsRateSetter diss, nonce 37.')

// rely with 0x01 in the first byte of the address word. viem reads the low 20
// bytes, so the decoded call re-encodes to different bytes than the calldata.
const cleanRely = encode('rely', [MOCK_OWNER])
emit(
  'spbeam-rely-dirty',
  call(SPBEAM, `${cleanRely.slice(0, 10)}01${cleanRely.slice(12)}` as Hex, 39),
  'Synthetic SPBEAM rely, nonce 39: the address word has a non-zero high byte. The calldata is malformed, so the decoding is withheld.'
)

// The nonce 28 call at nonce 40, carrying the safeTxHash of the same call at
// nonce 41: a hash that belongs to a different transaction and to no fixture.
const setCall = (nonce: number) =>
  call(SPBEAM, encode('set', [[{ id: b32('ETH-A'), bps: 625n }, { id: b32('SSR'), bps: 450n }, { id: b32('WSTETH-A'), bps: 700n }]]), nonce)
emit(
  'spbeam-set-hash-mismatch',
  setCall(40),
  'Synthetic SPBEAM set, nonce 40: the nonce 28 call with the safeTxHash of the same call at nonce 41. The safeTxHash does not match the transaction fields.',
  calculateSafeTxHash(1, SENTINEL_SAFE, setCall(41), '1.3.0').safeTxHash as Hex
)
