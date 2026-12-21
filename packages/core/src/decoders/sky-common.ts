/**
 * Helpers shared by the Sky / Maker-style contract decoders.
 *
 * These contracts follow the same conventions: `bytes32` identifiers holding
 * right-padded ASCII, rates expressed in basis points, and `rely`/`deny`/
 * `kiss`/`diss` authorisation functions.
 *
 * This module also holds the re-encode self-check that every built-in decoder
 * runs, and the one wording of its warnings.
 */

import type { Abi, Hex } from 'viem'
import { encodeFunctionData } from 'viem'
import { classifyReencode, trailingDataWarning } from '../utils/reencode.js'
import type { DecodedFunction, DecodedTransactionData } from './types.js'

/** A labeled value on a decoded call. */
export type Row = { label: string; value: string }

/**
 * Render a right-padded ASCII bytes32 id as its text label.
 *
 * Returns the label only when every non-padding byte is printable ASCII;
 * otherwise returns a marker, so a non-textual id is never dressed up as a
 * friendly name. Callers must always display the full bytes32 alongside this.
 * The label is a convenience, the bytes are the ground truth.
 */
export function bytes32ToLabel(value: Hex): string {
  const hex = value.slice(2)
  const bytes: number[] = []
  for (let i = 0; i < hex.length; i += 2) {
    bytes.push(parseInt(hex.slice(i, i + 2), 16))
  }

  // Strip right padding
  while (bytes.length > 0 && bytes[bytes.length - 1] === 0) {
    bytes.pop()
  }

  if (bytes.length === 0) return '(empty)'
  if (bytes.some(byte => byte < 0x20 || byte > 0x7e)) return '(not ASCII)'

  return String.fromCharCode(...bytes)
}

/** The ASCII text of a bytes32 id, or undefined when it is empty or not printable ASCII. */
export function bytes32Text(value: Hex): string | undefined {
  const label = bytes32ToLabel(value)
  return label === '(empty)' || label === '(not ASCII)' ? undefined : label
}

/**
 * Basis points as a percentage, exactly, with trailing zeros removed.
 * 1 bps is 0.01%: 450 is `4.5%`, 352 is `3.52%`, 1500 is `15%`.
 */
export function bpsToPercent(bps: bigint): string {
  const whole = bps / 100n
  const fraction = (bps % 100n).toString().padStart(2, '0').replace(/0+$/, '')
  return `${whole.toLocaleString('en-US')}${fraction ? `.${fraction}` : ''}%`
}

/** A rate in basis points as a percentage with its basis points, for example `4.5% (450 bps)`. */
export function bpsRate(bps: bigint): string {
  return `${bpsToPercent(bps)} (${bps.toLocaleString('en-US')} bps)`
}

/** The warning of a re-encode mismatch. The bytes go in rows, never in the sentence. */
export const REENCODE_MISMATCH_WARNING =
  '⚠️ The calldata is malformed. This can be a sign of tampering. Do not sign this transaction.'

/** The warning of a re-encode check that fails with an error. The error goes in an Error row. */
export const REENCODE_ERROR_WARNING =
  '⚠️ The calldata does not encode as a standard call. Verify the raw calldata by hand before signing.'

/**
 * Outcome of a decoder's re-encode self-check.
 *
 * `status` mirrors `ReencodeVerdict`, plus `unverifiable` for the case where
 * re-encoding could not be run at all. Callers map it to a risk level:
 * `mismatch` and `unverifiable` are hard failures, `trailing` is a warning that
 * the parameters are right but do not cover every byte in the call.
 */
export interface ReencodeCheck {
  status: 'exact' | 'trailing' | 'mismatch' | 'unverifiable'
  warnings: string[]
  /** The values that go with the warning: the bytes, or the error. Empty for `exact`. */
  rows: Row[]
  /** Set only for `trailing`: the bytes past the end of the arguments. */
  trailing?: Hex
  /** Set only for `trailing`: how many bytes those are. */
  extraBytes?: number
}

/**
 * Re-encode a decoded call and byte-compare it against the raw calldata.
 *
 * viem's decoder ignores bytes appended past the end of the encoded arguments,
 * so without this check a transaction carrying extra trailing calldata would
 * render as a clean, ordinary call. Classification is delegated to
 * `classifyReencode` so every surface in this tool agrees on what the bytes
 * mean.
 *
 * `rawLabel` names the compared bytes in the mismatch rows. A PAU Controller
 * call compares the bytes the facet receives, which carry the delegate
 * selector, so its caller names them.
 */
export function checkReencode(
  abi: Abi,
  functionName: string,
  args: readonly unknown[],
  data: Hex,
  rawLabel = 'Raw calldata'
): ReencodeCheck {
  let reencoded: Hex
  try {
    reencoded = encodeFunctionData({
      abi,
      functionName,
      args: args as never,
    })
  } catch {
    // The encoder's message can quote the decoded argument values, which the
    // withheld decoding must not show. The row states the fact only.
    return {
      status: 'unverifiable',
      warnings: [REENCODE_ERROR_WARNING],
      rows: [{ label: 'Error', value: 'The decoded parameters do not encode.' }],
    }
  }

  const verdict = classifyReencode(data, reencoded)

  if (verdict.kind === 'trailing') {
    return {
      status: 'trailing',
      warnings: [trailingDataWarning(verdict)],
      rows: [{ label: 'Extra calldata', value: verdict.trailing }],
      trailing: verdict.trailing,
      extraBytes: verdict.extraBytes,
    }
  }

  if (verdict.kind === 'mismatch') {
    return {
      status: 'mismatch',
      warnings: [REENCODE_MISMATCH_WARNING],
      rows: [
        { label: 'Standard encoding', value: reencoded },
        { label: rawLabel, value: data },
      ],
    }
  }

  return { status: 'exact', warnings: [], rows: [] }
}

/** The title of a call whose calldata does not re-encode to itself. */
export const REENCODE_MISMATCH_TITLE = 'Not decoded. The calldata is malformed.'
export const REENCODE_ERROR_TITLE = 'Not decoded. The calldata does not encode as a standard call.'

/**
 * Apply a re-encode check to a decoded call: its warning, its rows, its
 * structured signal and its risk. Changes `fn` in place and returns it.
 *
 * Trailing bytes leave the parameters correct. The decoding stays. The check
 * adds a warning, an Extra calldata row, the `trailingCalldata` signal and at
 * least medium risk.
 *
 * A mismatch, or a check that cannot run, means the decoding is not the bytes
 * being signed. The decoding is withheld, as for a CoW order that does not
 * match its orderUid or a PAU dispatch that does not match the chain: the
 * decoded title, rows, details, parameters, children and any warning built
 * from them are removed. The call keeps its envelope (target, calldata,
 * location, envelope fields), a neutral title, the check's warning, a Function
 * row with the signature, and the check's rows in full. It sets
 * `reencodeFailure` and high risk.
 */
export function applyReencode(fn: DecodedFunction, check: ReencodeCheck): DecodedFunction {
  if (check.status === 'exact') return fn
  if (check.status === 'trailing') {
    fn.warnings = [...(fn.warnings ?? []), ...check.warnings]
    fn.rows = [...(fn.rows ?? []), ...check.rows]
    fn.trailingCalldata = check.trailing
    if (fn.riskLevel !== 'high') fn.riskLevel = 'medium'
    return fn
  }
  fn.name = 'not decoded'
  fn.title = check.status === 'mismatch' ? REENCODE_MISMATCH_TITLE : REENCODE_ERROR_TITLE
  fn.parameters = []
  fn.rows = [{ label: 'Function', value: fn.signature }, ...check.rows]
  fn.warnings = [...check.warnings]
  delete fn.detailRows
  delete fn.hashes
  delete fn.children
  delete fn.typedSignature
  delete fn.cowOrder
  delete fn.trailingCalldata
  fn.reencodeFailure = check.status
  fn.riskLevel = 'high'
  return withExplanation(fn)
}

/**
 * The result of a single-call registry decoder, after its re-encode check.
 *
 * A failed check also goes in `generalWarnings`, which a renderer shows as a
 * failed verification of the decoder. Trailing bytes do not: the parameters
 * are correct.
 */
export function singleCallResult(main: DecodedFunction, check: ReencodeCheck): DecodedTransactionData {
  applyReencode(main, check)
  if (main.title !== undefined) withExplanation(main)
  if (check.status === 'mismatch' || check.status === 'unverifiable') {
    return { main, isMulticall: false, generalWarnings: [...check.warnings] }
  }
  return { main, isMulticall: false }
}

/**
 * Set a node's explanation to the plain text of its title and rows. The
 * renderers show the title and rows. The explanation serves a renderer that
 * shows only text.
 */
export function withExplanation(fn: DecodedFunction): DecodedFunction {
  fn.explanation = [
    fn.title ?? fn.name,
    ...(fn.rows ?? []).map(row => `${row.label}: ${row.value}`),
    ...(fn.detailRows ?? []).map(row => `${row.label}: ${row.value}`),
  ].join('\n')
  return fn
}
