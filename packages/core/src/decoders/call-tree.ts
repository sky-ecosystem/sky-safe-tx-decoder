/**
 * The call-tree dispatcher, and the top-level decoders built on it: Morpho
 * Bundler3, 1inch AggregationRouterV6, the UsdsPsmWrapper, MCD Jug and CoW
 * Protocol GPv2Settlement.
 *
 * `decodeTreeCall` picks the decoder for one call:
 *
 *   1. selector `0x6a761202`: an embedded Safe `execTransaction`, whatever the
 *      target;
 *   2. the target is Bundler3, GeneralAdapter1, AggregationRouterV6, the
 *      UsdsPsmWrapper, MCD Jug, or GPv2Settlement on a network in COW_NETWORKS;
 *   3. a decoder in the global registry for the target, such as the
 *      LockstakeEngine or PAU decoders the app registers;
 *   4. the selector is ERC-20 `approve`, `transfer` or `transferFrom`;
 *   5. otherwise the call is not decoded, high risk.
 *
 * See MORPHO-1INCH.md and COW.md.
 */

import type { Address, Hex } from 'viem'
import type { CustomDecoder, DecodedFunction, DecodedTransactionData } from './types.js'
import { decoderRegistry } from './registry.js'
import {
  BUNDLER3_ADDRESS,
  BUNDLER3_MULTICALL_SELECTOR,
  BUNDLER3_REENTER_SELECTOR,
  GENERAL_ADAPTER1_ADDRESS,
  decodeBundler3Node,
  decodeGeneralAdapter1Node,
} from './morpho-bundler3.js'
import {
  FILL_CONTRACT_ORDER_SELECTOR,
  FILL_ORDER_SELECTOR,
  ONEINCH_ROUTER_V6_ADDRESS,
  decodeOneInchNode,
} from './oneinch-router.js'
import {
  BUY_GEM_SELECTOR,
  SELL_GEM_SELECTOR,
  USDS_PSM_WRAPPER_ADDRESS,
  decodeUsdsPsmWrapperNode,
} from './usds-psm-wrapper.js'
import { ERC20_SELECTORS, decodeErc20Node } from './erc20.js'
import { JUG_DRIP_SELECTOR, MCD_JUG_ADDRESS, decodeJugNode } from './mcd-jug.js'
import { SAFE_EXEC_TRANSACTION_SELECTOR, decodeSafeExecNode } from './safe-exec.js'
import {
  COW_NETWORKS,
  GPV2_SETTLEMENT_ADDRESS,
  INVALIDATE_ORDER_SELECTOR,
  SET_PRE_SIGNATURE_SELECTOR,
  decodeCowSettlementNode,
  isCowSettlement,
} from './cow-settlement.js'
import {
  MAX_TREE_DEPTH,
  hasOwnFinding,
  flattenTree,
  liftChildRisk,
  notDecodedNode,
  placeNode,
  sameAddress,
  selectorOf,
  type TreeCallInput,
  type TreeContext,
  callLocation,
  actorName,
  senderRows,
  childPath,
} from './tree-common.js'

/** Wrap a registry decoder's result as a tree node. Its nested calls become children. */
function fromRegistryResult(result: DecodedTransactionData, call: TreeCallInput, ctx: TreeContext): DecodedFunction {
  resolveSender(result, ctx)
  const node = placeNode({ ...result.main }, call)
  // A decoding withheld by its re-encode check has no children to show.
  if (!node.reencodeFailure && result.nested && result.nested.length > 0) {
    node.children = result.nested.map((child, i) => {
      const path = childPath(call.path, i + 1)
      return {
        ...child,
        path,
        // A decoder that names the location keeps it, for example "Inner call".
        location: child.location ?? `Call ${i + 1}`,
        ...(child.target ? {} : { target: call.to }),
      }
    })
  }
  if (result.generalWarnings && result.generalWarnings.length > 0) {
    // A general warning repeats the warning of the call it belongs to: this
    // call or one of its children. It shows once, on that call. Only a
    // general warning no call carries goes on this call.
    const carried = new Set(flattenTree([node]).flatMap(n => n.warnings ?? []))
    const missing = result.generalWarnings.filter(warning => !carried.has(warning))
    if (missing.length > 0) {
      node.warnings = [...(node.warnings ?? []), ...missing]
      node.riskLevel = 'high'
    }
  }
  return liftChildRisk(node)
}

/**
 * Name the account that sends the call. A registry decoder writes "The sender"
 * as the subject of its titles, and "the sender" as the value of a row. The
 * title gets the sender's name. The row gets the sender's full address.
 */
function resolveSender(result: DecodedTransactionData, ctx: TreeContext): void {
  for (const node of flattenTree([result.main, ...(result.nested ?? [])])) {
    if (node.title?.startsWith('The sender ')) {
      node.title = `${actorName(ctx)} ${node.title.slice('The sender '.length)}`
      // A title that points to the Sender row gets that row.
      const sender = senderRows(ctx)
      if (sender.length > 0 && !(node.rows ?? []).some(row => row.label === 'Sender')) {
        node.rows = [...sender, ...(node.rows ?? [])]
      }
    }
    if (node.warnings) {
      node.warnings = node.warnings.map(w => (w.startsWith('⚠️ The sender ') ? `⚠️ ${actorName(ctx)} ${w.slice('⚠️ The sender '.length)}` : w))
    }
    if (ctx.executor && node.rows) {
      node.rows = node.rows.map(row => (row.value === 'the sender' ? { ...row, value: ctx.executor! } : row))
    }
  }
}

/** Decode one call in a tree. See the module comment for the order. */
export function decodeTreeCall(call: TreeCallInput, ctx: TreeContext): DecodedFunction {
  if (ctx.depth > MAX_TREE_DEPTH) {
    return notDecodedNode(call, `The call is more than ${MAX_TREE_DEPTH} levels deep.`)
  }

  if (call.data === '0x' || call.data.length <= 2) {
    return placeNode(
      {
        name: 'call with no calldata',
        signature: 'no calldata',
        parameters: [],
        explanation: `This call does not carry calldata. It sends only the value in its envelope to ${call.to}.`,
        riskLevel: 'low',
      },
      call
    )
  }
  if (call.data.length < 10) {
    return notDecodedNode(call, 'The calldata is shorter than a 4-byte selector.')
  }

  const selector = selectorOf(call.data)
  if (selector === SAFE_EXEC_TRANSACTION_SELECTOR) return decodeSafeExecNode(call, ctx)
  if (sameAddress(call.to, BUNDLER3_ADDRESS)) return decodeBundler3Node(call, ctx)
  if (sameAddress(call.to, GENERAL_ADAPTER1_ADDRESS)) return decodeGeneralAdapter1Node(call, ctx)
  if (sameAddress(call.to, ONEINCH_ROUTER_V6_ADDRESS)) return decodeOneInchNode(call, ctx)
  if (sameAddress(call.to, USDS_PSM_WRAPPER_ADDRESS)) return decodeUsdsPsmWrapperNode(call, ctx)
  if (sameAddress(call.to, MCD_JUG_ADDRESS)) return decodeJugNode(call, ctx)
  if (isCowSettlement(call.to, ctx.network)) return decodeCowSettlementNode(call, ctx)
  const registered = decoderRegistry.decode(call.to, call.data, ctx.network)
  if (registered) return fromRegistryResult(registered, call, ctx)

  if (ERC20_SELECTORS.includes(selector)) return decodeErc20Node(call, ctx)

  return notDecodedNode(call, `The tool has no decoder for selector ${selectorOf(call.data)}.`)
}

/** Decode a top-level call as a tree, with no executor known. */
export function decodeCallTree(to: Address, data: Hex, network: string): DecodedFunction {
  return decodeTreeCall({ to, data, path: '' }, { network, depth: 0, decode: decodeTreeCall })
}

/**
 * Turn a top-level tree node into the decoder result shape.
 *
 * The root's children become `nested`. The root carries a summary of every
 * high-risk or trailing-calldata call in the tree, by path, so a renderer that
 * shows only the root's warnings still names them.
 */
function toTransactionData(root: DecodedFunction): DecodedTransactionData {
  const { children, ...main } = root
  const all = flattenTree(children)
  const trailing = all.filter(node => node.trailingCalldata !== undefined && node.path)
  // Report the calls with a high finding of their own.
  const leaves = all.filter(node => node.riskLevel === 'high' && node.path && hasOwnFinding(node))
  const warnings = [...(main.warnings ?? [])]
  const where = (nodes: DecodedFunction[]) => nodes.map(node => callLocation(node)).join('; ')
  if (leaves.length > 0) {
    warnings.push(`⚠️ High-risk entries below: ${where(leaves)}. Read each entry before signing.`)
  }
  if (trailing.length > 0) {
    warnings.push(`⚠️ Entries with bytes after the decoded arguments: ${where(trailing)}.`)
  }
  // A call whose re-encode check failed makes the whole decoding a failed
  // verification. Read from the structured signal, never from the warning
  // text. The failed call's decoding is withheld, so its warnings are the
  // check's own.
  const hardFailures = [
    ...new Set(
      flattenTree([root])
        .filter(node => node.reencodeFailure !== undefined)
        .flatMap(node => node.warnings ?? [])
    ),
  ]
  return {
    main: { ...main, warnings },
    ...(children && children.length > 0 ? { nested: children } : {}),
    isMulticall: !!children && children.length > 0,
    ...(hardFailures.length > 0 ? { generalWarnings: hardFailures } : {}),
  }
}

/** A top-level decoder for one contract, built on the call-tree dispatcher. */
class TreeDecoder implements CustomDecoder {
  constructor(
    readonly contractAddress: Address,
    readonly contractName: string,
    private readonly selectors: readonly string[],
    private readonly functions: readonly string[],
    readonly network: string = 'ethereum'
  ) {}

  canDecode(to: Address, data: Hex): boolean {
    return sameAddress(to, this.contractAddress) && this.selectors.includes(selectorOf(data))
  }

  decode(data: Hex): DecodedTransactionData {
    const root = decodeCallTree(this.contractAddress, data, this.network)
    // The root's own envelope is the Safe transaction, which the page shows.
    delete root.target
    delete root.rawCalldata
    delete root.path
    return toTransactionData(root)
  }

  getSupportedFunctions(): string[] {
    return [...this.functions]
  }
}

/** Morpho Bundler3: `multicall` and `reenter`, decoded to every level. */
export function createBundler3Decoder(): CustomDecoder {
  return new TreeDecoder(
    BUNDLER3_ADDRESS,
    'Morpho Bundler3',
    [BUNDLER3_MULTICALL_SELECTOR, BUNDLER3_REENTER_SELECTOR],
    ['multicall', 'reenter']
  )
}

/** 1inch AggregationRouterV6: `fillOrder` and `fillContractOrder`. */
export function createOneInchRouterDecoder(): CustomDecoder {
  return new TreeDecoder(
    ONEINCH_ROUTER_V6_ADDRESS,
    '1inch AggregationRouterV6',
    [FILL_ORDER_SELECTOR, FILL_CONTRACT_ORDER_SELECTOR],
    ['fillOrder', 'fillContractOrder']
  )
}

/** UsdsPsmWrapper: `sellGem` and `buyGem`. */
export function createUsdsPsmWrapperDecoder(): CustomDecoder {
  return new TreeDecoder(
    USDS_PSM_WRAPPER_ADDRESS,
    'UsdsPsmWrapper',
    [SELL_GEM_SELECTOR, BUY_GEM_SELECTOR],
    ['sellGem', 'buyGem']
  )
}

/** MCD Jug: `drip`. */
export function createJugDecoder(): CustomDecoder {
  return new TreeDecoder(MCD_JUG_ADDRESS, 'MCD Jug', [JUG_DRIP_SELECTOR], ['drip'])
}

/** CoW Protocol GPv2Settlement: `setPreSignature` and `invalidateOrder`, one decoder per network in COW_NETWORKS. */
export function createCowSettlementDecoders(): CustomDecoder[] {
  return Object.keys(COW_NETWORKS).map(
    network =>
      new TreeDecoder(
        GPV2_SETTLEMENT_ADDRESS,
        'CoW Protocol GPv2Settlement',
        [SET_PRE_SIGNATURE_SELECTOR, INVALIDATE_ORDER_SELECTOR],
        ['setPreSignature', 'invalidateOrder'],
        network
      )
  )
}

/**
 * Decode one call the Safe makes with the built-in decoders: the
 * transaction's own call, or one entry of its MultiSend batch.
 *
 * Covers what the registry covers, plus the call-tree decoders that are not
 * registered for a target: an embedded Safe `execTransaction` and ERC-20
 * `approve`, `transfer` and `transferFrom`. The entry is sent by the Safe, so
 * `executor` is the Safe, and a 1inch fill compares its allowed taker with it.
 * Every node is re-encoded and byte-compared.
 *
 * Returns undefined when no built-in decoder covers the call, so the caller
 * falls back to the Safe API decoding or the not-decoded state.
 */
export function decodeBuiltIn(
  to: Address,
  data: Hex,
  network: string,
  options: { executor?: Address; safe?: Address } = {}
): DecodedTransactionData | undefined {
  if (data.length < 10) return undefined
  const selector = selectorOf(data)
  const registered = decoderRegistry.getDecoder(to, network)
  const tree =
    selector === SAFE_EXEC_TRANSACTION_SELECTOR ||
    (registered instanceof TreeDecoder && registered.canDecode(to, data)) ||
    (!registered && ERC20_SELECTORS.includes(selector))
  if (!tree) {
    const result = decoderRegistry.decode(to, data, network)
    if (result) resolveSender(result, { network, executor: options.executor, safe: options.safe, depth: 0, decode: decodeTreeCall })
    return result
  }
  const root = decodeTreeCall(
    { to, data, path: '' },
    { network, executor: options.executor, safe: options.safe, depth: 0, decode: decodeTreeCall }
  )
  delete root.target
  delete root.rawCalldata
  delete root.path
  return toTransactionData(root)
}

/** The top-level decoders this module adds. Register each with the registry. */
export function createCallTreeDecoders(): CustomDecoder[] {
  return [
    createBundler3Decoder(),
    createOneInchRouterDecoder(),
    createUsdsPsmWrapperDecoder(),
    createJugDecoder(),
    ...createCowSettlementDecoders(),
  ]
}
