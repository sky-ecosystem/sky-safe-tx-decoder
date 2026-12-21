/**
 * Check the frozen PAU dispatch table against the chain, for one transaction.
 *
 * The frozen table in `pau-dispatch-table.ts` is a copy of on-chain state. Its
 * failure mode is asymmetric. A stale entry does not fail to decode: the
 * Controller forwards the argument bytes unchanged, so a rewired selector keeps
 * the same argument shape and the decoding still round-trips — under the wrong
 * function name. Showing a signer `swap(...)` when the bytes execute something
 * else is the failure this tool exists to prevent, and no amount of re-encode
 * checking catches it.
 *
 * This module closes that gap where a network is available. It runs ONE
 * `eth_call` to `Controller.getDispatches(bytes4[])` with exactly the selectors
 * the transaction contains, and compares the answer to the frozen entries.
 *
 * Three outcomes, and the caller must render each differently:
 *
 * - **verified** — every frozen entry matches the chain. Say so.
 * - **mismatch** — at least one does not. REFUSE to present the decoding. The
 *   decoded arguments are not trustworthy as a description of what executes.
 * - **unavailable** — no RPC, no network, no answer within
 *   {@link PAU_DISPATCH_CHECK_TIMEOUT_MS}, or a malformed answer. Decode
 *   normally with the frozen table date stated as a caveat. This is also the
 *   permanent state of the CLI, which makes no network calls.
 *
 * Like the Sourcify fallback, this is an async layer the web UI drives. Nothing
 * here is imported by the synchronous `CustomDecoder` path.
 */

import type { Address, Hex } from 'viem'
import { decodeFunctionData, decodeFunctionResult, encodeFunctionData } from 'viem'
import {
  comparePauDispatch,
  findPauControllerTable,
  findPauWire,
  type PauControllerTable,
  type PauDispatch,
  type PauDispatchMismatch,
} from './pau-common.js'
import { PAU_DISPATCH_TABLES } from './pau-dispatch-table.js'
import { PAU_ADMINISTERED_AGENTS, PAU_BATCH_CALL_SELECTOR, PAU_CALL_SELECTOR } from './pau-agent.js'
import { PAS_CALL_CONTROLLER_ACTION_SELECTOR, PAS_CONFIGURATOR_ABI, PAS_CONFIGURATOR_ADDRESS } from './pas-configurator.js'
import {
  MULTISEND_SELECTOR,
  SAFE_EXEC_TRANSACTION_SELECTOR,
  decodeExecTransaction,
  parseMultiSendStrict,
} from './safe-exec.js'

/**
 * The time limit of the `getDispatches` call, in milliseconds. When the RPC
 * endpoint does not answer in this time, the result is `unavailable`.
 */
export const PAU_DISPATCH_CHECK_TIMEOUT_MS = 10_000

/** `getDispatches(bytes4[])` on the Controller. All Controllers expose it. */
const GET_DISPATCHES_ABI = [
  {
    type: 'function',
    name: 'getDispatches',
    stateMutability: 'view',
    inputs: [{ name: 'callSelectors', type: 'bytes4[]' }],
    outputs: [
      {
        name: 'dispatches',
        type: 'tuple[]',
        components: [
          { name: 'facet', type: 'address' },
          { name: 'delegateSelector', type: 'bytes4' },
        ],
      },
    ],
  },
] as const

const AGENT_ABI = [
  {
    type: 'function',
    name: 'batchCall',
    stateMutability: 'payable',
    inputs: [
      { name: 'targets', type: 'address[]' },
      { name: 'data', type: 'bytes[]' },
      { name: 'values', type: 'uint256[]' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'call',
    stateMutability: 'payable',
    inputs: [
      { name: 'target', type: 'address' },
      { name: 'data', type: 'bytes' },
    ],
    outputs: [],
  },
] as const

/** One Controller and the call selectors a transaction sends it. */
export interface PauVerificationTarget {
  controller: Address
  /** Distinct call selectors, in the order they first appear. Full 4 bytes. */
  callSelectors: Hex[]
}

export type PauVerificationStatus = 'verified' | 'mismatch' | 'unavailable'

export interface PauVerification {
  controller: Address
  status: PauVerificationStatus
  /** Selectors that were compared. */
  callSelectors: Hex[]
  /** Empty unless `status` is `mismatch`. */
  mismatches: PauDispatchMismatch[]
  /** Set when the Controller is in the frozen tables. */
  frozenAtBlock?: number
  frozenAtDate?: string
  /**
   * Selectors the frozen table does not hold. The decoder already reports these
   * as undecodable, so they are carried for the caller's message, not compared.
   */
  unknownSelectors: Hex[]
  /** Why the check could not run, when `status` is `unavailable`. */
  reason?: string
}

/**
 * Which Controllers and selectors a call to a PAU AdministeredAgent would
 * reach. Pure: it reads calldata and the frozen tables, nothing else.
 *
 * Returns an empty array when `to` is not a known AdministeredAgent, when the
 * call is neither `batchCall` nor `call`, or when no target is a Controller in
 * the frozen tables. A Controller the tables do not cover cannot be checked against them,
 * so it is left out — the decoder reports it as undecodable on its own.
 */
export function pauVerificationTargets(
  to: string,
  data: Hex,
  tables: readonly PauControllerTable[] = PAU_DISPATCH_TABLES
): PauVerificationTarget[] {
  const agent = PAU_ADMINISTERED_AGENTS.find(
    candidate => candidate.address.toLowerCase() === to.trim().toLowerCase()
  )
  if (!agent) return []
  const selector = data.slice(0, 10).toLowerCase()
  if (selector !== PAU_BATCH_CALL_SELECTOR && selector !== PAU_CALL_SELECTOR) return []

  let targets: readonly Address[]
  let calls: readonly Hex[]
  try {
    const decoded = decodeFunctionData({ abi: AGENT_ABI, data })
    const args = (decoded.args ?? []) as readonly unknown[]
    // `call(address,bytes)` is a batch of one.
    targets = decoded.functionName === 'call' ? [args[0] as Address] : (args[0] as readonly Address[])
    calls = decoded.functionName === 'call' ? [args[1] as Hex] : (args[1] as readonly Hex[])
  } catch {
    return []
  }

  const byController = new Map<string, PauVerificationTarget>()

  for (let i = 0; i < targets.length; i++) {
    const target = targets[i]
    if (!target) continue
    const table = findPauControllerTable(tables, target)
    if (!table) continue

    const call = calls[i] ?? '0x'
    if (call.length < 10) continue
    const selector = call.slice(0, 10).toLowerCase() as Hex

    const key = table.controller.toLowerCase()
    const existing = byController.get(key)
    if (existing) {
      if (!existing.callSelectors.includes(selector)) existing.callSelectors.push(selector)
    } else {
      byController.set(key, { controller: table.controller, callSelectors: [selector] })
    }
  }

  return [...byController.values()]
}

/** One call to a PAU AdministeredAgent inside an embedded Safe transaction. */
export interface PauEmbeddedCall {
  /**
   * The position of the call in the embedded Safe transaction: 0 for a single
   * call, the entry index for a MultiSend batch. It is the index of the call
   * among the children of the decoded `execTransaction` node.
   */
  index: number
  to: Address
  data: Hex
}

/**
 * The calls to a PAU AdministeredAgent that an `execTransaction` call carries.
 * Pure: it reads calldata, nothing else.
 *
 * It reads the shape that `decodeSafeExecNode` renders: one inner call, or a
 * delegatecall to `multiSend` whose entries are the calls. It goes one level
 * deep. A PAU call inside a further embedded Safe transaction is not returned.
 */
export function pauEmbeddedCalls(data: Hex): PauEmbeddedCall[] {
  if (data.slice(0, 10).toLowerCase() !== SAFE_EXEC_TRANSACTION_SELECTOR) return []
  const exec = decodeExecTransaction(data)
  if (!exec) return []
  let calls: PauEmbeddedCall[]
  if (exec.data.slice(0, 10).toLowerCase() === MULTISEND_SELECTOR && exec.operation === 1) {
    const parsed = parseMultiSendStrict(exec.data)
    if (!parsed.ok) return []
    calls = parsed.entries.map((entry, index) => ({ index, to: entry.to, data: entry.data }))
  } else if (exec.data.length > 2) {
    calls = [{ index: 0, to: exec.to, data: exec.data }]
  } else {
    return []
  }
  return calls.filter(call =>
    PAU_ADMINISTERED_AGENTS.some(agent => agent.address.toLowerCase() === call.to.toLowerCase())
  )
}

/** The key of an embedded PAU call, under the key of the call that carries it. */
export function pauEmbeddedKey(parentKey: string, index: number): string {
  return `${parentKey}/embedded/${index}`
}

/**
 * The Controller call inside a PAS Configurator `callControllerAction`, read
 * from calldata alone. Pure. Index 0: the decoded controller action carries
 * the inner call as its only child.
 *
 * Returns null when `data` is not a `callControllerAction` call or does not
 * decode. The caller checks the target: only a call to the Configurator
 * carries a controller action.
 */
export function pauControllerActionCall(data: Hex): PauEmbeddedCall | null {
  if (data.slice(0, 10).toLowerCase() !== PAS_CALL_CONTROLLER_ACTION_SELECTOR) return null
  try {
    const decoded = decodeFunctionData({ abi: PAS_CONFIGURATOR_ABI, data })
    if (decoded.functionName !== 'callControllerAction') return null
    const [controller, inner] = decoded.args as readonly [Address, Hex]
    return { index: 0, to: controller, data: inner }
  } catch {
    return null
  }
}

/**
 * The live check target of a PAS controller action whose controller is a PAU
 * Controller in the frozen tables: that Controller and the inner call
 * selector. Empty for any other call. Pure.
 */
export function pauControllerActionTargets(
  to: string,
  data: Hex,
  tables: readonly PauControllerTable[] = PAU_DISPATCH_TABLES
): PauVerificationTarget[] {
  if (to.trim().toLowerCase() !== PAS_CONFIGURATOR_ADDRESS.toLowerCase()) return []
  const call = pauControllerActionCall(data)
  if (!call || call.data.length < 10) return []
  const table = findPauControllerTable(tables, call.to)
  if (!table) return []
  return [{ controller: table.controller, callSelectors: [call.data.slice(0, 10).toLowerCase() as Hex] }]
}

/**
 * The targets of the live check for one call of a transaction, by key: the
 * call itself under `key`; each PAU call in an embedded Safe transaction under
 * {@link pauEmbeddedKey}; and the inner Controller call of a PAS controller
 * action under `pauEmbeddedKey(key, 0)`, the key of the child that decodes
 * it. Pure.
 */
export function pauKeyedVerificationTargets(
  key: string,
  to: string,
  data: Hex,
  tables: readonly PauControllerTable[] = PAU_DISPATCH_TABLES
): Array<{ key: string; target: PauVerificationTarget }> {
  const out = pauVerificationTargets(to, data, tables).map(target => ({ key, target }))
  for (const call of pauEmbeddedCalls(data)) {
    const embeddedKey = pauEmbeddedKey(key, call.index)
    for (const target of pauVerificationTargets(call.to, call.data, tables)) {
      out.push({ key: embeddedKey, target })
    }
  }
  for (const target of pauControllerActionTargets(to, data, tables)) {
    out.push({ key: pauEmbeddedKey(key, 0), target })
  }
  return out
}

/**
 * One target per Controller, with the selectors of every target for it, in
 * the order they first appear. The live check makes one `eth_call` per
 * Controller for the whole transaction.
 */
export function mergePauVerificationTargets(
  targets: readonly PauVerificationTarget[]
): PauVerificationTarget[] {
  const byController = new Map<string, PauVerificationTarget>()
  for (const target of targets) {
    const key = target.controller.toLowerCase()
    const existing = byController.get(key)
    if (!existing) {
      byController.set(key, { controller: target.controller, callSelectors: [...target.callSelectors] })
      continue
    }
    for (const selector of target.callSelectors) {
      if (!existing.callSelectors.includes(selector)) existing.callSelectors.push(selector)
    }
  }
  return [...byController.values()]
}

/**
 * The part of a Controller's result that concerns `callSelectors`, the
 * selectors of one call. The status is what a check of those selectors alone
 * gives: unavailable when the Controller check was unavailable or none of the
 * selectors has a frozen entry, mismatch when one of them differs, and
 * verified otherwise.
 */
export function pauVerificationFor(result: PauVerification, callSelectors: readonly Hex[]): PauVerification {
  const mine = (selector: Hex) => callSelectors.some(own => own.toLowerCase() === selector.toLowerCase())
  const scoped: PauVerification = {
    ...result,
    callSelectors: result.callSelectors.filter(mine),
    unknownSelectors: result.unknownSelectors.filter(mine),
    mismatches: result.mismatches.filter(mismatch => mine(mismatch.callSelector)),
  }
  if (result.status === 'unavailable') return scoped
  if (scoped.callSelectors.length === 0) {
    return {
      ...scoped,
      status: 'unavailable',
      mismatches: [],
      callSelectors: [...callSelectors],
      reason: 'no frozen entry among these selectors to check',
    }
  }
  return { ...scoped, status: scoped.mismatches.length > 0 ? 'mismatch' : 'verified' }
}

/**
 * Compare the frozen entries for one Controller against the chain.
 *
 * One `eth_call`, with exactly the selectors the transaction contains. Any
 * transport or shape problem yields `unavailable`, never a false `verified` and
 * never a false `mismatch`: a check that reports a mismatch on a network
 * hiccup teaches a signer to ignore the mismatch banner.
 */
export async function verifyPauDispatches(opts: {
  rpcUrl: string
  target: PauVerificationTarget
  tables?: readonly PauControllerTable[]
  signal?: AbortSignal
}): Promise<PauVerification> {
  const { rpcUrl, target, tables = PAU_DISPATCH_TABLES, signal } = opts

  const table = findPauControllerTable(tables, target.controller)
  const base: PauVerification = {
    controller: target.controller,
    status: 'unavailable',
    callSelectors: target.callSelectors,
    mismatches: [],
    unknownSelectors: [],
    ...(table ? { frozenAtBlock: table.frozenAtBlock, frozenAtDate: table.frozenAtDate } : {}),
  }

  if (!table) {
    return { ...base, reason: 'no frozen dispatch table for this Controller' }
  }

  const known = target.callSelectors.filter(selector => findPauWire(table, selector))
  const unknownSelectors = target.callSelectors.filter(selector => !findPauWire(table, selector))

  if (known.length === 0) {
    return {
      ...base,
      unknownSelectors,
      reason: 'no frozen entry among these selectors to check',
    }
  }

  let dispatches: readonly PauDispatch[]
  try {
    const raw = await rpcCall(
      rpcUrl,
      {
        to: table.controller,
        data: encodeFunctionData({
          abi: GET_DISPATCHES_ABI,
          functionName: 'getDispatches',
          args: [known],
        }),
      },
      signal
    )
    if (raw === null) {
      return { ...base, unknownSelectors, reason: 'the RPC endpoint did not answer' }
    }
    dispatches = decodeFunctionResult({
      abi: GET_DISPATCHES_ABI,
      functionName: 'getDispatches',
      data: raw as Hex,
    }) as readonly PauDispatch[]
  } catch (error) {
    return {
      ...base,
      unknownSelectors,
      reason: error instanceof Error ? error.message : String(error),
    }
  }

  if (dispatches.length !== known.length) {
    return {
      ...base,
      unknownSelectors,
      reason:
        `getDispatches returned ${dispatches.length} entries for ${known.length} selectors`,
    }
  }

  const mismatches: PauDispatchMismatch[] = []
  for (let i = 0; i < known.length; i++) {
    const selector = known[i]
    const onChain = dispatches[i]
    if (!selector || !onChain) continue
    const wire = findPauWire(table, selector)
    if (!wire) continue
    const mismatch = comparePauDispatch(wire, onChain)
    if (mismatch) mismatches.push(mismatch)
  }

  return {
    ...base,
    callSelectors: known,
    unknownSelectors,
    mismatches,
    status: mismatches.length > 0 ? 'mismatch' : 'verified',
  }
}

/**
 * One `eth_call`, with a time limit of {@link PAU_DISPATCH_CHECK_TIMEOUT_MS}.
 * Returns null on any transport failure, abort, timeout, or malformed
 * response, so the caller reports `unavailable` rather than a verdict.
 *
 * The time limit races the whole call, so a fetch or a body read that ignores
 * the abort signal still ends at the limit. An abort of `signal` aborts the
 * fetch, as before.
 */
async function rpcCall(
  rpcUrl: string,
  call: { to: string; data: Hex },
  signal?: AbortSignal
): Promise<string | null> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>(resolve => {
    timer = setTimeout(() => {
      abort()
      resolve(null)
    }, PAU_DISPATCH_CHECK_TIMEOUT_MS)
  })
  try {
    return await Promise.race([sendRpcCall(rpcUrl, call, controller.signal), timeout])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

async function sendRpcCall(
  rpcUrl: string,
  call: { to: string; data: Hex },
  signal: AbortSignal
): Promise<string | null> {
  try {
    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'eth_call',
        params: [call, 'latest'],
      }),
      signal,
    })
    if (!response.ok) return null
    const json = (await response.json()) as { result?: unknown }
    return typeof json.result === 'string' ? json.result : null
  } catch {
    return null
  }
}
