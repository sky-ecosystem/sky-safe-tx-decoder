/**
 * EIP-712 typed-data signatures found inside decoded calls.
 *
 * A decoder that finds a signed typed-data message in calldata records a
 * `TypedSignatureClaim` on its node: the format, the message, the signature
 * and the account that must have signed it. `resolveTypedSignatures` then
 * recovers the signer with viem's `hashTypedData` and
 * `recoverTypedDataAddress`, and states the result on the node.
 *
 * Formats are registered by id, so other formats (Permit2, EIP-2612 permit,
 * CoW orders, Safe messages) can be added with one `registerTypedDataFormat`
 * call each. Only the 1inch AggregationRouterV6 Order is registered here.
 */

import type { Address, Hex, TypedDataDomain } from 'viem'
import { hashTypedData, recoverTypedDataAddress } from 'viem'
import type { DecodedFunction } from './types.js'
import { flattenTree, sameAddress } from './tree-common.js'
import { getNetwork } from '../api/networks.js'

/** One typed-data format: how to build its domain, and its types. */
export interface TypedDataFormat {
  id: string
  /** What the signature authorizes, for messages, for example "1inch order". */
  label: string
  /** The role of the signer, for messages, for example "maker". */
  signerRole: string
  /**
   * What happens when the signature is not the signer's, as one sentence. For
   * a 1inch order: the router checks the signature only on a first fill.
   */
  rejection: string
  domain: (context: { chainId: number; verifyingContract: Address }) => TypedDataDomain
  types: Record<string, ReadonlyArray<{ name: string; type: string }>>
  primaryType: string
}

const FORMATS = new Map<string, TypedDataFormat>()

/** Register a typed-data format by its id. */
export function registerTypedDataFormat(format: TypedDataFormat): void {
  FORMATS.set(format.id, format)
}

export function getTypedDataFormat(id: string): TypedDataFormat | undefined {
  return FORMATS.get(id)
}

/** The 1inch AggregationRouterV6 limit order: `EIP712("1inch Aggregation Router", "6")`, `OrderLib`. */
export const ONEINCH_ORDER_V6_FORMAT_ID = '1inch-aggregation-router-v6-order'

registerTypedDataFormat({
  id: ONEINCH_ORDER_V6_FORMAT_ID,
  label: '1inch limit order',
  signerRole: 'maker',
  rejection: 'The 1inch router rejects a first fill of this order.',
  domain: ({ chainId, verifyingContract }) => ({ name: '1inch Aggregation Router', version: '6', chainId, verifyingContract }),
  types: {
    Order: [
      { name: 'salt', type: 'uint256' },
      { name: 'maker', type: 'address' },
      { name: 'receiver', type: 'address' },
      { name: 'makerAsset', type: 'address' },
      { name: 'takerAsset', type: 'address' },
      { name: 'makingAmount', type: 'uint256' },
      { name: 'takingAmount', type: 'uint256' },
      { name: 'makerTraits', type: 'uint256' },
    ],
  },
  primaryType: 'Order',
})

/** A typed-data signature a decoder found in a call. */
export interface TypedSignatureClaim {
  format: string
  verifyingContract: Address
  message: Record<string, unknown>
  /** The 65-byte signature, or null for a contract signature. */
  signature: Hex | null
  /** The account the call says signed it. */
  claimedSigner: Address
  /** True when the signer is a contract that checks the signature itself (EIP-1271). */
  contractSigner: boolean
}

export type TypedSignatureResult =
  | { kind: 'recovered'; hash: Hex; signer: Address; matches: boolean }
  | { kind: 'contract'; hash: Hex; signer: Address }
  | { kind: 'invalid'; hash: Hex | null; error: string }

/** Hash a typed-data message and recover its signer. */
export async function recoverTypedDataSigner(input: {
  domain: TypedDataDomain
  types: Record<string, ReadonlyArray<{ name: string; type: string }>>
  primaryType: string
  message: Record<string, unknown>
  signature: Hex | null
  claimedSigner: Address
  contractSigner: boolean
}): Promise<TypedSignatureResult> {
  let hash: Hex
  try {
    hash = hashTypedData({
      domain: input.domain,
      types: input.types,
      primaryType: input.primaryType,
      message: input.message,
    } as unknown as Parameters<typeof hashTypedData>[0])
  } catch (error) {
    return { kind: 'invalid', hash: null, error: error instanceof Error ? error.message : String(error) }
  }
  if (input.contractSigner || input.signature === null) {
    return { kind: 'contract', hash, signer: input.claimedSigner }
  }
  try {
    const signer = await recoverTypedDataAddress({
      domain: input.domain,
      types: input.types,
      primaryType: input.primaryType,
      message: input.message,
      signature: input.signature,
    } as unknown as Parameters<typeof recoverTypedDataAddress>[0])
    return { kind: 'recovered', hash, signer, matches: sameAddress(signer, input.claimedSigner) }
  } catch (error) {
    return { kind: 'invalid', hash, error: error instanceof Error ? error.message : String(error) }
  }
}

/** Each node with a typed signature, and the network it is on. */
type Claimed = DecodedFunction & { typedSignature?: TypedSignatureClaim }

/**
 * Recover every typed-data signature in a decoded tree, and state the result
 * on its node: a row that names the signer
 * on its own line. The signer also becomes an address parameter, so the
 * address book check sees it.
 */
export async function resolveTypedSignatures(
  decoded: { main: DecodedFunction; nested?: DecodedFunction[] } | null | undefined,
  network: string
): Promise<void> {
  if (!decoded) return
  let chainId: number
  try {
    chainId = getNetwork(network).chainId
  } catch {
    return
  }
  for (const node of flattenTree([decoded.main, ...(decoded.nested ?? [])]) as Claimed[]) {
    const claim = node.typedSignature
    if (!claim) continue
    const format = getTypedDataFormat(claim.format)
    if (!format) continue
    const result = await recoverTypedDataSigner({
      domain: format.domain({ chainId, verifyingContract: claim.verifyingContract }),
      types: format.types,
      primaryType: format.primaryType,
      message: claim.message,
      signature: claim.signature,
      claimedSigner: claim.claimedSigner,
      contractSigner: claim.contractSigner,
    })
    applyResult(node, format, claim, result)
  }
}

function applyResult(node: DecodedFunction, format: TypedDataFormat, claim: TypedSignatureClaim, result: TypedSignatureResult): void {
  // The signer goes first: a signer checks it against the address book. The
  // message hash recovers the signer and is not shown. A sentence does not
  // carry an address, so each address goes in its own row.
  const signer: Array<{ label: string; value: string }> = []
  if (result.kind === 'recovered') {
    signer.push({ label: 'Signed by', value: result.signer })
    if (!result.matches) {
      signer.push(
        { label: `${capitalize(format.signerRole)} in the order`, value: claim.claimedSigner },
        {
          label: 'Signature',
          value: `The signer is not the ${format.signerRole} of the ${format.label}. ${format.rejection}`,
        }
      )
    }
    node.parameters = [...node.parameters, { name: `${format.signerRole} (recovered from the signature)`, type: 'address', value: result.signer }]
  } else if (result.kind === 'contract') {
    signer.push(
      { label: 'Signed by', value: result.signer },
      {
        label: 'Signature',
        value:
          `A smart-contract wallet signs the ${format.label}. The tool does not verify the signature of a ` +
          `smart-contract wallet. Confirm the ${format.signerRole} address with the counterparty before signing.`,
      }
    )
  } else {
    signer.push({
      label: 'Signed by',
      value: `The signature does not recover to an address. ${format.rejection}`,
    })
  }
  node.rows = [...signer, ...(node.rows ?? [])]
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
