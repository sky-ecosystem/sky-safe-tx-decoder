/**
 * Writes the synthetic examples for the CoW Protocol GPv2Settlement decoder:
 * dev-mock fixtures, and the same transactions as CLI and Paste-a-transaction
 * JSON.
 *
 * Run from the repository root:
 *
 *   pnpm --filter @shield3/sky-safe-cli exec tsx ../../scripts/generate-cow-fixtures.ts
 *
 * Everything is synthetic: the dev mock's sentinel Safe as the owner, the
 * receivers, the amounts and the app data. Each dev-mock fixture carries a
 * `cowOrders` map from orderUid to the CoW API answer the dev mock serves for
 * it. A null answer is a 404. The CLI files do not carry it: the CLI reads the
 * real CoW API, which does not know these orders.
 *
 * - cow-presign-sell, nonce 19: a sell order of USDC for USDS;
 * - cow-presign-buy-eth, nonce 20: a buy order of ETH for USDS, to another receiver;
 * - cow-presign-partial, nonce 21: a partially fillable sell order;
 * - cow-unsign, nonce 22: the removal of the pre-signature of the nonce 19 order;
 * - cow-invalidate, nonce 23: the cancellation of the nonce 20 order;
 * - cow-not-found, nonce 24: an order the CoW API does not return;
 * - cow-mismatch, nonce 25: a CoW API answer that does not match the orderUid;
 * - cow-owner-not-safe, nonce 26: an order whose owner is not the Safe;
 * - cow-bad-uid-length, nonce 27: an orderUid of 55 bytes.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodeFunctionData, getAddress, type Address, type Hex } from 'viem'
import { calculateSafeTxHash } from '../packages/core/src/hash/calculator.js'
import { COW_NATIVE_ETH, GPV2_SETTLEMENT_ABI, GPV2_SETTLEMENT_ADDRESS } from '../packages/core/src/decoders/cow-settlement.js'
import { COW_OTHER_RECEIVER, COW_USDC, COW_USDS, buildCowOrder } from '../packages/core/src/test-helpers/cow-order.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SENTINEL_SAFE = getAddress('0xfeedfacefeedfacefeedfacefeedfacefeedface')
const OTHER_OWNER = getAddress('0xabbaabbaabbaabbaabbaabbaabbaabbaabbaabba')
const ZERO_ADDRESS: Address = '0x0000000000000000000000000000000000000000'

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

function call(data: Hex, nonce: number): Fields {
  return {
    to: GPV2_SETTLEMENT_ADDRESS,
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

function emit(name: string, fields: Fields, description: string, cowOrders: Record<string, unknown>): void {
  const record = {
    safe: SENTINEL_SAFE,
    ...fields,
    isExecuted: false,
    isSuccessful: null,
    confirmations: [],
    dataDecoded: null,
  }
  // Both files carry the safeTxHash computed from their own fields, so the
  // app and the CLI show the match state.
  const safeTxHash = calculateSafeTxHash(1, SENTINEL_SAFE, fields, '1.3.0').safeTxHash
  write(`packages/ui/src/dev/fixtures/${name}.json`, {
    description,
    version: '1.3.0',
    transaction: { ...record, safeTxHash },
    cowOrders,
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

const sell = buildCowOrder({ owner: SENTINEL_SAFE })
const buyEth = buildCowOrder({
  owner: SENTINEL_SAFE,
  kind: 'buy',
  sellToken: COW_USDS,
  buyToken: COW_NATIVE_ETH,
  sellAmount: 40_000n * 10n ** 18n,
  buyAmount: 10n * 10n ** 18n,
  receiver: COW_OTHER_RECEIVER,
})
const partial = buildCowOrder({
  owner: SENTINEL_SAFE,
  partiallyFillable: true,
  sellToken: COW_USDS,
  buyToken: COW_USDC,
  sellAmount: 1_000_000n * 10n ** 18n,
  buyAmount: 999_000n * 10n ** 6n,
})
const notFound = buildCowOrder({ owner: SENTINEL_SAFE, sellAmount: 100_000n * 10n ** 6n })
const mismatch = buildCowOrder({ owner: SENTINEL_SAFE, sellAmount: 50_000n * 10n ** 6n, buyAmount: 49_900n * 10n ** 18n })
const otherOwner = buildCowOrder({ owner: OTHER_OWNER })
const shortUid = sell.uid.slice(0, -2) as Hex

emit('cow-presign-sell', call(sell.presign(), 19), 'Synthetic CoW Protocol setPreSignature, nonce 19: a sell order of USDC for USDS.', {
  [sell.uid]: sell.api,
})
emit(
  'cow-presign-buy-eth',
  call(buyEth.presign(), 20),
  'Synthetic CoW Protocol setPreSignature, nonce 20: a buy order of ETH for USDS, to a receiver other than the owner.',
  { [buyEth.uid]: buyEth.api }
)
emit(
  'cow-presign-partial',
  call(partial.presign(), 21),
  'Synthetic CoW Protocol setPreSignature, nonce 21: a partially fillable sell order of USDS for USDC.',
  { [partial.uid]: partial.api }
)
emit('cow-unsign', call(sell.presign(false), 22), 'Synthetic CoW Protocol setPreSignature(false), nonce 22: the nonce 19 order.', {
  [sell.uid]: sell.api,
})
emit('cow-invalidate', call(buyEth.invalidate(), 23), 'Synthetic CoW Protocol invalidateOrder, nonce 23: the nonce 20 order.', {
  [buyEth.uid]: buyEth.api,
})
emit(
  'cow-not-found',
  call(notFound.presign(), 24),
  'Synthetic CoW Protocol setPreSignature, nonce 24: the CoW API does not return the order.',
  { [notFound.uid]: null }
)
emit(
  'cow-mismatch',
  call(mismatch.presign(), 25),
  'Synthetic CoW Protocol setPreSignature, nonce 25: the CoW API answer does not match the orderUid.',
  { [mismatch.uid]: { ...mismatch.api, buyAmount: (1n * 10n ** 18n).toString() } }
)
emit(
  'cow-owner-not-safe',
  call(otherOwner.presign(), 26),
  'Synthetic CoW Protocol setPreSignature, nonce 26: the order owner is not the Safe.',
  { [otherOwner.uid]: otherOwner.api }
)
emit(
  'cow-bad-uid-length',
  call(encodeFunctionData({ abi: GPV2_SETTLEMENT_ABI, functionName: 'setPreSignature', args: [shortUid, true] }), 27),
  'Synthetic CoW Protocol setPreSignature, nonce 27: an orderUid of 55 bytes.',
  {}
)
