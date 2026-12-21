/**
 * Custom decoder types and interfaces
 */

import type { Address, Hex } from 'viem'

/**
 * Decoded function call with human-readable explanation
 */
export interface DecodedFunction {
  /** Function name (e.g., "lock") */
  name: string

  /** Function signature (e.g., "lock(address,uint256,uint256,uint16)") */
  signature: string

  /** Decoded parameters */
  parameters: Array<{
    name: string
    type: string
    value: string | bigint | boolean
  }>

  /** Human-readable explanation of what this function does */
  explanation: string

  /**
   * The contract this call is addressed to.
   *
   * Set by decoders that unpack a batch, where each nested call has its own
   * target. A renderer shows it on the call itself, so the raw and the decoded
   * halves of one call stay together instead of being listed twice.
   */
  target?: Address

  /**
   * The complete calldata of this call, exactly as signed.
   *
   * Set alongside `target` for a nested call. Always the full byte sequence — a
   * renderer may put it behind a disclosure, and must never shorten it.
   */
  rawCalldata?: Hex

  /**
   * The bytes past the end of the decoded arguments, in full, when the
   * decoder's re-encode check found any. Unset when the call re-encodes
   * exactly.
   *
   * Solidity ignores these bytes, so the decoded parameters stay correct, but
   * the display does not cover every byte being signed. This is the structured
   * signal: a caller reads it, never the warning text. isCallFullyDecoded
   * treats it as not fully decoded.
   */
  trailingCalldata?: Hex

  /**
   * Set when the decoder's re-encode check failed: `mismatch` when the decoded
   * parameters re-encode to different bytes than the calldata, `unverifiable`
   * when the check could not run. Unset when the call re-encodes exactly or
   * only has bytes after its arguments.
   *
   * This is the structured signal of a hard failure. A caller reads it, never
   * the warning text. The call's decoding is withheld: it keeps a neutral
   * title, the check's warning and rows, and none of the decoded title, rows,
   * parameters or children. A failure anywhere in a decoding raises the
   * decoding's `generalWarnings`.
   */
  reencodeFailure?: 'mismatch' | 'unverifiable'

  /**
   * The call's position in a decoded call tree, as numbers only, for example
   * `1.2.3`: the first call, its second child, that child's third child. An
   * internal identifier. A renderer never shows it.
   */
  path?: string

  /**
   * A short label for where the call sits in its parent, for example
   * "Flash loan step 2" or "Embedded Safe transaction, call 4". A renderer
   * shows it and shows the nesting by indentation.
   */
  location?: string

  /**
   * The fields of the envelope that carries this call, other than its target
   * and calldata. For example a Bundler3 `Call` has `value`, `skipRevert` and
   * `callbackHash`, and a MultiSend entry has `operation` and `value`.
   */
  callFields?: Array<{
    name: string
    type: string
    value: string | bigint | boolean
  }>

  /**
   * The calls this call makes that the decoder also decoded, in order. Each
   * child carries its own `path`, `target`, `rawCalldata`, warnings and risk.
   * A renderer shows them under this call, recursively.
   */
  children?: DecodedFunction[]

  /**
   * A plain-language title for a signer, for example "The Safe approves
   * UsdsPsmWrapper to spend at most 250,000 USDC." Set by the call-tree
   * decoders. A renderer shows it under the call's location.
   */
  title?: string

  /** Labeled values in readable units, shown by default. Raw values stay in `parameters`. */
  rows?: Array<{ label: string; value: string }>

  /**
   * Labeled values a signer does not act on, shown only in the details. For
   * example an ETH value of 0 or an order flag that is off.
   */
  detailRows?: Array<{ label: string; value: string }>


  /** Hashes shown on their own labeled lines, never inside prose. */
  hashes?: Array<{ label: string; value: Hex }>


  /**
   * A typed-data (EIP-712) signature this call carries, for
   * `resolveTypedSignatures` to recover. See typed-data.ts.
   */
  typedSignature?: {
    format: string
    verifyingContract: Address
    message: Record<string, unknown>
    signature: Hex | null
    claimedSigner: Address
    contractSigner: boolean
  }

  /**
   * A CoW Protocol orderUid this call carries, for `resolveCowOrders` to look
   * up in the CoW API and verify against the uid. See cow-settlement.ts.
   */
  cowOrder?: CowOrderClaim

  /** Warnings specific to this function */
  warnings?: string[]

  /** Risk level */
  riskLevel?: 'none' | 'low' | 'medium' | 'high'
}

/**
 * A CoW Protocol orderUid in a GPv2Settlement call, parsed from calldata.
 * The order fields are not in the transaction. `resolveCowOrders` reads them
 * from the CoW API.
 */
export interface CowOrderClaim {
  /** The call: a pre-signature, its removal, or a cancellation. */
  action: 'presign' | 'unsign' | 'invalidate'
  /** The full 56-byte orderUid. */
  uid: Hex
  /** Bytes 0 to 31 of the uid: the EIP-712 order digest. */
  digest: Hex
  /** Bytes 32 to 51 of the uid. */
  owner: Address
  /** Bytes 52 to 55 of the uid, a Unix time. */
  validTo: number
  /** The GPv2Settlement address the call goes to: the EIP-712 verifying contract. */
  settlement: Address
  /** The subject of the title: the account that sends the call. */
  actor: string
  /** True when the sender is known and is the owner. */
  ownerIsSender: boolean
  /** True when the sender is known and is not the owner: GPv2Settlement reverts the call. */
  reverts: boolean
  /** The rows the decoder states from the uid alone. Every lookup result keeps them. */
  baseRows: Array<{ label: string; value: string }>
}

/**
 * Result of decoding a transaction that may contain nested calls
 */
export interface DecodedTransactionData {
  /** Main function call */
  main: DecodedFunction

  /** Nested calls (e.g., from multicall) */
  nested?: DecodedFunction[]

  /** Whether this is a multicall */
  isMulticall: boolean

  /** General warnings about the transaction */
  generalWarnings?: string[]
}

/**
 * Custom decoder interface for specific contracts
 */
export interface CustomDecoder {
  /** Contract address this decoder handles */
  readonly contractAddress: Address

  /** Contract name for display */
  readonly contractName: string

  /** Network this decoder is for (optional, defaults to all networks) */
  readonly network?: string

  /**
   * Check if this decoder can handle the given transaction
   */
  canDecode(to: Address, data: Hex): boolean

  /**
   * Decode the transaction data
   * @returns Decoded transaction with explanations
   * @throws {Error} if decoding fails
   */
  decode(data: Hex): DecodedTransactionData

  /**
   * Get list of supported function signatures
   * Used to warn about unsupported functions
   */
  getSupportedFunctions(): string[]
}
