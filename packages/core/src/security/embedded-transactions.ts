/**
 * Safe transactions embedded in a decoded call: an `execTransaction` on the
 * same Safe, found anywhere in the decoded tree.
 *
 * The outer transaction uses nonce N and increments it before its call runs,
 * so the k-th embedded transaction on the same Safe, in execution order, runs
 * at nonce N + k. Its safeTxHash at that nonce is what the Safe's owners
 * signed for it. A signer compares it with the hash they signed.
 *
 * The fields come from the decoded `execTransaction` parameters, which are
 * re-encoded and byte-compared against the calldata at decode time.
 *
 * The finder also writes each nonce into the title of its decoded card, which
 * the decoder writes without one.
 */

import type { Address, Hex } from 'viem'
import type { DecodedFunction, DecodedTransactionData } from '../decoders/types.js'
import { callLocation, flattenTree, sameAddress } from '../decoders/tree-common.js'
import { EMBEDDED_TITLE_START } from '../decoders/safe-exec.js'
import { calculateSafeTxHash, type SafeTxHashResult } from '../hash/calculator.js'
import type { SafeTransactionData } from '../types.js'

export interface EmbeddedSafeTransaction {
  /** Where the execTransaction call sits, in plain words. */
  location: string
  target: Address
  /** The nonce it runs at. */
  nonce: string
  fields: Omit<SafeTransactionData, 'nonce'>
  /** Its hashes at that nonce, or null when the version is not supported. */
  hashes: SafeTxHashResult | null
}

function param(node: DecodedFunction, name: string): unknown {
  return node.parameters.find(p => p.name === name)?.value
}

/**
 * Every execTransaction on `safeAddress` in the decoded trees, in execution
 * order. `trees` lists the transaction's own decoding, or one decoding per
 * MultiSend entry with its position in the batch.
 */
export function findEmbeddedSafeTransactions(input: {
  trees: ReadonlyArray<{ decoded: DecodedTransactionData | null | undefined; batch?: number }>
  chainId: number
  safeAddress: Address
  version: string
  nonce: string | number | bigint
}): EmbeddedSafeTransaction[] {
  const out: EmbeddedSafeTransaction[] = []
  let k = 0
  for (const { decoded, batch } of input.trees) {
    if (!decoded) continue
    for (const node of flattenTree([decoded.main, ...(decoded.nested ?? [])])) {
      if (node.name !== 'execTransaction' || node.signature !== 'execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)') continue
      const target = node.target
      if (!target || !sameAddress(target, input.safeAddress)) continue
      k += 1
      const nonce = (BigInt(input.nonce) + BigInt(k)).toString()
      // The decoder does not know the nonce. Write it into the card's title.
      if (node.title?.startsWith(EMBEDDED_TITLE_START) && !node.title.startsWith(`${EMBEDDED_TITLE_START} at nonce`)) {
        node.title = `${EMBEDDED_TITLE_START} at nonce ${nonce}${node.title.slice(EMBEDDED_TITLE_START.length)}`
      }
      const fields: Omit<SafeTransactionData, 'nonce'> = {
        to: param(node, 'to') as Address,
        value: param(node, 'value') as bigint,
        data: param(node, 'data') as Hex,
        operation: Number(param(node, 'operation')) as SafeTransactionData['operation'],
        safeTxGas: param(node, 'safeTxGas') as bigint,
        baseGas: param(node, 'baseGas') as bigint,
        gasPrice: param(node, 'gasPrice') as bigint,
        gasToken: param(node, 'gasToken') as Address,
        refundReceiver: param(node, 'refundReceiver') as Address,
      }
      let hashes: SafeTxHashResult | null = null
      try {
        hashes = calculateSafeTxHash(input.chainId, input.safeAddress, { ...fields, nonce }, input.version)
      } catch {
        hashes = null
      }
      out.push({ location: callLocation(node, batch ? `Call ${batch}` : undefined), target, nonce, fields, hashes })
    }
  }
  return out
}
