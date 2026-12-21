/**
 * Writes the synthetic examples for the Bundler3, GeneralAdapter1, embedded
 * Safe transaction, 1inch and UsdsPsmWrapper decoders: dev-mock fixtures, and
 * the same transactions as CLI and Paste-a-transaction JSON.
 *
 * Run from the repository root:
 *
 *   pnpm --filter @shield3/sky-safe-cli exec tsx ../../scripts/generate-flash-loan-fixtures.ts
 *
 * Everything is synthetic: the dev mock's sentinel Safe, fixed test keys, the
 * order and the amounts. Each decoder has its own example:
 *
 * - flash-loan-bundle, nonce 15: a minimal Bundler3 bundle. It takes a flash
 *   loan through GeneralAdapter1, sends the loan to the Safe, runs an embedded
 *   Safe transaction that makes one plain token transfer, and pulls the
 *   repayment;
 * - flash-loan-bundle-embedded, nonce 16: that embedded transaction on its own;
 * - oneinch-fill, nonce 17: a 1inch AggregationRouterV6 fillOrder on its own;
 * - psm-sell-gem, nonce 18: a UsdsPsmWrapper sellGem on its own.
 *
 * The dev-mock fixtures and the CLI files carry the safeTxHash computed from
 * their own fields.
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { getAddress, type Address, type Hex } from 'viem'
import { buildBundle, buildOneInchFill, buildPsmCall } from '../packages/core/src/test-helpers/flash-loan-bundle.js'
import { calculateSafeTxHash } from '../packages/core/src/hash/calculator.js'
import { USDS_PSM_WRAPPER_ADDRESS } from '../packages/core/src/decoders/usds-psm-wrapper.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SENTINEL_SAFE = getAddress('0xfeedfacefeedfacefeedfacefeedfacefeedface')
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

function emit(name: string, fields: Fields, description: string): void {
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

async function main(): Promise<void> {
  const bundle = await buildBundle({ safe: SENTINEL_SAFE, nonce: 15n })
  const { signatures: _signatures, ...embedded } = bundle.embedded
  emit(
    'flash-loan-bundle',
    bundle.outer,
    'Synthetic Morpho Bundler3 bundle, nonce 15: a GeneralAdapter1 flash loan whose steps send the loan to the Safe, run an embedded Safe transaction for nonce 16 that makes one token transfer, and pull the repayment.'
  )
  emit('flash-loan-bundle-embedded', embedded, 'Synthetic embedded Safe transaction, nonce 16, on its own: one token transfer.')

  const fill = await buildOneInchFill({ taker: SENTINEL_SAFE })
  emit('oneinch-fill', call(fill.to, fill.data, 17), 'Synthetic 1inch AggregationRouterV6 fillOrder, nonce 17, on its own.')
  emit(
    'psm-sell-gem',
    call(USDS_PSM_WRAPPER_ADDRESS, buildPsmCall('sellGem', SENTINEL_SAFE), 18),
    'Synthetic UsdsPsmWrapper sellGem, nonce 18, on its own.'
  )
  console.log(`embedded safeTxHash ${bundle.embeddedSafeTxHash}`)
}

main().catch(error => {
  console.error(error)
  process.exit(1)
})
