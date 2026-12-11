/**
 * 1inch AggregationRouterV6 limit-order fills: `fillOrder` and
 * `fillContractOrder`.
 *
 * ABI, `Order` layout and trait bit positions are transcribed from
 * `contracts/networks/AggregationRouterV6.mainnet.sol:AggregationRouterV6`,
 * verified on Sourcify (exact match). See MORPHO-1INCH.md.
 *
 * `Address`, `MakerTraits` and `TakerTraits` are user-defined value types over
 * `uint256`, so they encode as `uint256`. The router reads an `Address` as its
 * low 160 bits.
 */

import type { Address, Hex } from 'viem'
import { decodeFunctionData, encodeAbiParameters, keccak256, parseAbi, parseAbiParameters, concat, toHex, stringToHex } from 'viem'
import type { DecodedFunction } from './types.js'
import { ONEINCH_ORDER_V6_FORMAT_ID } from './typed-data.js'
import {
  checksum,
  describeAmount,
  notDecodedNode,
  placeNode,
  selectorOf,
  withReencode,
  readableAmount,
  titleAmount,
  knownToken,
  tokenName,
  actorName,
  senderRows,
  type TreeCallInput,
  type TreeContext,
} from './tree-common.js'

/** 1inch AggregationRouterV6 on Ethereum mainnet. */
export const ONEINCH_ROUTER_V6_ADDRESS: Address = '0x111111125421cA6dc452d289314280a0f8842A65'

export const ONEINCH_ROUTER_V6_ABI = parseAbi([
  'struct Order { uint256 salt; uint256 maker; uint256 receiver; uint256 makerAsset; uint256 takerAsset; uint256 makingAmount; uint256 takingAmount; uint256 makerTraits; }',
  'function fillOrder(Order order, bytes32 r, bytes32 vs, uint256 amount, uint256 takerTraits) payable returns (uint256, uint256, bytes32)',
  'function fillContractOrder(Order order, bytes signature, uint256 amount, uint256 takerTraits) returns (uint256, uint256, bytes32)',
])

/** `fillOrder((uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256),bytes32,bytes32,uint256,uint256)`. */
export const FILL_ORDER_SELECTOR = '0x9fda64bd'
/** `fillContractOrder((uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256),bytes,uint256,uint256)`. */
export const FILL_CONTRACT_ORDER_SELECTOR = '0xcc713a04'

const BIT = (n: number): bigint => 1n << BigInt(n)
const LOW_160 = BIT(160) - 1n
const LOW_80 = BIT(80) - 1n
const UINT40 = BIT(40) - 1n

/** MakerTraitsLib flag bits. */
export const MAKER_TRAIT_BITS = {
  noPartialFills: 255,
  allowMultipleFills: 254,
  preInteraction: 252,
  postInteraction: 251,
  needCheckEpochManager: 250,
  hasExtension: 249,
  usePermit2: 248,
  unwrapWeth: 247,
} as const

/** TakerTraitsLib flag bits and fields. */
export const TAKER_TRAIT_BITS = {
  makerAmount: 255,
  unwrapWeth: 254,
  skipOrderPermit: 253,
  usePermit2: 252,
  argsHasTarget: 251,
} as const

/** A decoded `IOrderMixin.Order`. Address fields keep their full uint256. */
export interface LimitOrder {
  salt: bigint
  maker: bigint
  receiver: bigint
  makerAsset: bigint
  takerAsset: bigint
  makingAmount: bigint
  takingAmount: bigint
  makerTraits: bigint
}

/** The address the router reads from an `Address` field: its low 160 bits. */
export function orderAddress(value: bigint): Address {
  return checksum(toHex(value & LOW_160, { size: 20 }))
}

/** `makerTraits`, field by field. */
export interface MakerTraits {
  raw: bigint
  noPartialFills: boolean
  allowMultipleFills: boolean
  preInteraction: boolean
  postInteraction: boolean
  needCheckEpochManager: boolean
  hasExtension: boolean
  usePermit2: boolean
  unwrapWeth: boolean
  /** Bits 0 to 79. 0 means any taker. */
  allowedSender: bigint
  /** Bits 80 to 119, a Unix timestamp. 0 means no expiry. */
  expiration: bigint
  /** Bits 120 to 159. */
  nonceOrEpoch: bigint
  /** Bits 160 to 199. */
  series: bigint
}

export function interpretMakerTraits(raw: bigint): MakerTraits {
  const has = (bit: number) => (raw & BIT(bit)) !== 0n
  return {
    raw,
    noPartialFills: has(MAKER_TRAIT_BITS.noPartialFills),
    allowMultipleFills: has(MAKER_TRAIT_BITS.allowMultipleFills),
    preInteraction: has(MAKER_TRAIT_BITS.preInteraction),
    postInteraction: has(MAKER_TRAIT_BITS.postInteraction),
    needCheckEpochManager: has(MAKER_TRAIT_BITS.needCheckEpochManager),
    hasExtension: has(MAKER_TRAIT_BITS.hasExtension),
    usePermit2: has(MAKER_TRAIT_BITS.usePermit2),
    unwrapWeth: has(MAKER_TRAIT_BITS.unwrapWeth),
    allowedSender: raw & LOW_80,
    expiration: (raw >> 80n) & UINT40,
    nonceOrEpoch: (raw >> 120n) & UINT40,
    series: (raw >> 160n) & UINT40,
  }
}

/** `takerTraits`, field by field. */
export interface TakerTraits {
  raw: bigint
  /** Bit 255. Set: `amount` is the making amount. Clear: `amount` is the taking amount. */
  isMakingAmount: boolean
  unwrapWeth: boolean
  skipOrderPermit: boolean
  usePermit2: boolean
  argsHasTarget: boolean
  /** Bits 224 to 247. */
  argsExtensionLength: bigint
  /** Bits 200 to 223. */
  argsInteractionLength: bigint
  /** Bits 0 to 183. */
  threshold: bigint
  /** Bits 184 to 199 and 248 to 250, which TakerTraitsLib does not define. */
  undefinedBits: bigint
}

export function interpretTakerTraits(raw: bigint): TakerTraits {
  const has = (bit: number) => (raw & BIT(bit)) !== 0n
  const thresholdMask = BIT(184) - 1n
  const defined =
    thresholdMask |
    (0xffffffn << 200n) |
    (0xffffffn << 224n) |
    BIT(251) |
    BIT(252) |
    BIT(253) |
    BIT(254) |
    BIT(255)
  return {
    raw,
    isMakingAmount: has(TAKER_TRAIT_BITS.makerAmount),
    unwrapWeth: has(TAKER_TRAIT_BITS.unwrapWeth),
    skipOrderPermit: has(TAKER_TRAIT_BITS.skipOrderPermit),
    usePermit2: has(TAKER_TRAIT_BITS.usePermit2),
    argsHasTarget: has(TAKER_TRAIT_BITS.argsHasTarget),
    argsExtensionLength: (raw >> 224n) & 0xffffffn,
    argsInteractionLength: (raw >> 200n) & 0xffffffn,
    threshold: raw & thresholdMask,
    undefinedBits: raw & ~defined & (BIT(256) - 1n),
  }
}

/** A decoded fill. */
export interface DecodedFill {
  functionName: 'fillOrder' | 'fillContractOrder'
  order: LimitOrder
  amount: bigint
  takerTraits: bigint
  /** fillOrder only: the compact signature. */
  r?: Hex
  vs?: Hex
  /** fillContractOrder only: the maker contract's signature bytes. */
  signature?: Hex
}

/** The router's EIP-712 domain: `EIP712("1inch Aggregation Router", "6")`. */
export const ONEINCH_ROUTER_V6_DOMAIN = { name: '1inch Aggregation Router', version: '6' } as const

/** `Order(uint256 salt,address maker,address receiver,address makerAsset,address takerAsset,uint256 makingAmount,uint256 takingAmount,uint256 makerTraits)`. */
export const ONEINCH_ORDER_TYPE =
  'Order(uint256 salt,address maker,address receiver,address makerAsset,address takerAsset,uint256 makingAmount,uint256 takingAmount,uint256 makerTraits)'

/**
 * The order hash the router signs and checks, as `OrderLib.hash` computes it:
 * keccak256(typehash || the eight order words), then the EIP-712 digest with
 * the router's domain. The words are hashed as given, so address fields with
 * high bits set hash as the router hashes them.
 */
export function oneInchOrderHash(order: LimitOrder, chainId: number, router: Address = ONEINCH_ROUTER_V6_ADDRESS): Hex {
  const domainSeparator = keccak256(
    encodeAbiParameters(parseAbiParameters('bytes32, bytes32, bytes32, uint256, address'), [
      keccak256(stringToHex('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)')),
      keccak256(stringToHex(ONEINCH_ROUTER_V6_DOMAIN.name)),
      keccak256(stringToHex(ONEINCH_ROUTER_V6_DOMAIN.version)),
      BigInt(chainId),
      router,
    ])
  )
  const structHash = keccak256(
    encodeAbiParameters(parseAbiParameters('bytes32, uint256, uint256, uint256, uint256, uint256, uint256, uint256, uint256'), [
      keccak256(stringToHex(ONEINCH_ORDER_TYPE)),
      order.salt,
      order.maker,
      order.receiver,
      order.makerAsset,
      order.takerAsset,
      order.makingAmount,
      order.takingAmount,
      order.makerTraits,
    ])
  )
  return keccak256(concat(['0x1901', domainSeparator, structHash]))
}

/** Decode a fill, or null when the calldata is not one. */
export function decodeFill(data: Hex): DecodedFill | null {
  try {
    const decoded = decodeFunctionData({ abi: ONEINCH_ROUTER_V6_ABI, data })
    if (decoded.functionName === 'fillOrder') {
      const [order, r, vs, amount, takerTraits] = decoded.args
      return { functionName: 'fillOrder', order: { ...order }, amount, takerTraits, r, vs }
    }
    const [order, signature, amount, takerTraits] = decoded.args
    return { functionName: 'fillContractOrder', order: { ...order }, amount, takerTraits, signature }
  } catch {
    return null
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** A Unix time as a date a person reads, for example "1 Jan 2030, 00:00 UTC". */
export function humanDate(seconds: bigint): string {
  const date = new Date(Number(seconds) * 1000)
  if (Number.isNaN(date.getTime())) return `${seconds.toString()} (Unix time)`
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}, ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())} UTC`
}

function hex80(value: bigint): Hex {
  return toHex(value, { size: 10 })
}

function yesNo(value: boolean): string {
  return value ? 'set' : 'clear'
}

/** Decode a call to the router as a tree node. */
export function decodeOneInchNode(call: TreeCallInput, ctx: TreeContext): DecodedFunction {
  const selector = selectorOf(call.data)
  if (selector !== FILL_ORDER_SELECTOR && selector !== FILL_CONTRACT_ORDER_SELECTOR) {
    return notDecodedNode(
      call,
      `The tool decodes only fillOrder and fillContractOrder on the 1inch router. The selector is ${selector}.`
    )
  }

  let decoded: ReturnType<typeof decodeFunctionData<typeof ONEINCH_ROUTER_V6_ABI>>
  try {
    decoded = decodeFunctionData({ abi: ONEINCH_ROUTER_V6_ABI, data: call.data })
  } catch (error) {
    return notDecodedNode(
      call,
      `The calldata does not decode against AggregationRouterV6: ${error instanceof Error ? error.message : String(error)}.`
    )
  }

  const order = decoded.args[0]
  const amount = decoded.functionName === 'fillOrder' ? decoded.args[3] : decoded.args[2]
  const takerTraitsRaw = decoded.functionName === 'fillOrder' ? decoded.args[4] : decoded.args[3]
  const maker = orderAddress(order.maker)
  const receiver = orderAddress(order.receiver)
  const makerAsset = orderAddress(order.makerAsset)
  const takerAsset = orderAddress(order.takerAsset)
  const mt = interpretMakerTraits(order.makerTraits)
  const tt = interpretTakerTraits(takerTraitsRaw)

  const parameters: DecodedFunction['parameters'] = [
    { name: 'order.salt', type: 'uint256', value: order.salt },
    { name: 'order.maker', type: 'address', value: maker },
    { name: 'order.receiver', type: 'address', value: order.receiver === 0n ? `${receiver} (zero: the maker receives)` : receiver },
    { name: 'order.makerAsset', type: 'address', value: makerAsset },
    { name: 'order.takerAsset', type: 'address', value: takerAsset },
    { name: 'order.makingAmount', type: 'uint256', value: order.makingAmount },
    { name: 'order.takingAmount', type: 'uint256', value: order.takingAmount },
    { name: 'order.makerTraits', type: 'MakerTraits', value: toHex(order.makerTraits, { size: 32 }) },
  ]
  if (decoded.functionName === 'fillOrder') {
    parameters.push(
      { name: 'r', type: 'bytes32', value: decoded.args[1] },
      { name: 'vs', type: 'bytes32', value: decoded.args[2] }
    )
  } else {
    parameters.push({ name: 'signature', type: 'bytes', value: decoded.args[1] })
  }
  parameters.push(
    { name: 'amount', type: 'uint256', value: amount },
    { name: 'takerTraits', type: 'TakerTraits', value: toHex(takerTraitsRaw, { size: 32 }) }
  )

  const node: DecodedFunction = {
    name: decoded.functionName,
    signature:
      decoded.functionName === 'fillOrder'
        ? 'fillOrder((uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256),bytes32,bytes32,uint256,uint256)'
        : 'fillContractOrder((uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256),bytes,uint256,uint256)',
    parameters,
    explanation: '',
    riskLevel: 'low',
  }
  placeNode(node, call)

  // Address fields hold a full uint256. The router reads the low 160 bits.
  const highBitNotes: string[] = []
  for (const [name, value] of [
    ['maker', order.maker],
    ['receiver', order.receiver],
    ['makerAsset', order.makerAsset],
    ['takerAsset', order.takerAsset],
  ] as const) {
    if (value >> 160n !== 0n) {
      highBitNotes.push(`order.${name} has extra bits above the 160 address bits. The 1inch router ignores the extra bits.`)
    }
  }

  // Expiry, against the clock at decode time.
  const expiryText =
    mt.expiration === 0n
      ? 'none (0)'
      : `${mt.expiration.toString()} (${new Date(Number(mt.expiration) * 1000).toISOString()})`

  // Allowed taker: 0, or the low 80 bits of the sender.
  let takerText: string
  if (mt.allowedSender === 0n) {
    takerText = `${hex80(0n)} (any taker)`
  } else if (ctx.executor) {
    const executorLow = BigInt(ctx.executor) & LOW_80
    if (executorLow === mt.allowedSender) {
      takerText = `${hex80(mt.allowedSender)}, which matches the low 80 bits of the executing account ${ctx.executor}`
    } else {
      takerText = `${hex80(mt.allowedSender)}, which does not match the low 80 bits of the executing account ${ctx.executor} (${hex80(executorLow)})`
    }
  } else {
    takerText = `${hex80(mt.allowedSender)}. Compare it with the low 80 bits of the account that sends this call`
  }

  // Taker traits for this use.
  const takerExtras: string[] = []
  if (tt.unwrapWeth) takerExtras.push('bit 254 unwrap WETH')
  if (tt.skipOrderPermit) takerExtras.push('bit 253 skip order permit')
  if (tt.usePermit2) takerExtras.push('bit 252 use Permit2')
  if (tt.argsHasTarget) takerExtras.push('bit 251 args has target')
  if (tt.argsExtensionLength !== 0n) takerExtras.push(`extension length ${tt.argsExtensionLength.toString()}`)
  if (tt.argsInteractionLength !== 0n) takerExtras.push(`interaction length ${tt.argsInteractionLength.toString()}`)
  if (tt.undefinedBits !== 0n) takerExtras.push(`undefined bits ${toHex(tt.undefinedBits, { size: 32 })}`)

  const amountMeaning = tt.isMakingAmount
    ? `amount ${describeAmount(ctx.network, makerAsset, amount)} is the making amount. The threshold ` +
      `${describeAmount(ctx.network, takerAsset, tt.threshold)} is the maximum taking amount.`
    : `amount ${describeAmount(ctx.network, takerAsset, amount)} is the taking amount: what the taker gives. ` +
      `The threshold ${describeAmount(ctx.network, makerAsset, tt.threshold)} is the minimum making amount: ` +
      `what the taker receives${tt.threshold === 0n ? '. A threshold of 0 does not set a minimum' : ''}.`

  node.explanation =
    `Fill of a 1inch limit order through AggregationRouterV6 ${ONEINCH_ROUTER_V6_ADDRESS}. For the whole order, ` +
    `the maker gives ${describeAmount(ctx.network, makerAsset, order.makingAmount)} and receives ` +
    `${describeAmount(ctx.network, takerAsset, order.takingAmount)}. The sender of the call is the taker.\n\n` +
    `  • Maker: ${maker}\n` +
    `  • Receiver: ${order.receiver === 0n ? `${receiver} (zero: the maker, ${maker}, receives)` : receiver}\n` +
    `  • ${amountMeaning}\n` +
    `  • Partial fills (bit 255 no-partial-fills ${yesNo(mt.noPartialFills)}): ${mt.noPartialFills ? 'not allowed' : 'allowed'}\n` +
    `  • Multiple fills (bit 254 ${yesNo(mt.allowMultipleFills)}): ${mt.allowMultipleFills ? 'allowed' : 'not allowed'}\n` +
    `  • Pre-interaction (bit 252 ${yesNo(mt.preInteraction)}): ${mt.preInteraction ? 'present' : 'none'}\n` +
    `  • Post-interaction (bit 251 ${yesNo(mt.postInteraction)}): ${mt.postInteraction ? 'present' : 'none'}\n` +
    `  • Extension (bit 249 ${yesNo(mt.hasExtension)}): ${mt.hasExtension ? 'present' : 'none'}\n` +
    `  • Epoch manager check (bit 250): ${yesNo(mt.needCheckEpochManager)}; Permit2 (bit 248): ` +
    `${yesNo(mt.usePermit2)}; unwrap WETH (bit 247): ${yesNo(mt.unwrapWeth)}\n` +
    `  • Expiry (bits 80 to 119): ${expiryText}\n` +
    `  • Allowed taker (bits 0 to 79): ${takerText}\n` +
    `  • Nonce or epoch: ${mt.nonceOrEpoch.toString()}; series: ${mt.series.toString()}`

  // What a signer reads: what the sender gives and receives, from the call's
  // own fill amount and threshold, and the order's conditions. The title does
  // not carry addresses. The addresses go in rows. Facts a signer does not act
  // on go in the details.
  const actor = actorName(ctx)
  // The router caps the fill at the order's remaining amount, and checks the
  // threshold as a rate per `amount` (OrderMixin._fill). So `amount` is an
  // upper bound and the threshold is a rate, never an exact amount.
  const amountAsset = tt.isMakingAmount ? makerAsset : takerAsset
  const limitAsset = tt.isMakingAmount ? takerAsset : makerAsset
  const amountText = titleAmount(ctx.network, amountAsset, amount)
  const limitText = titleAmount(ctx.network, limitAsset, tt.threshold)
  const subject = actor === 'The sender' ? 'the sender' : actor === 'The Safe' ? 'the Safe' : actor
  if (tt.isMakingAmount) {
    node.title =
      `${actor} fills a 1inch limit order. ${actor} receives at most ${amountText}` +
      (tt.threshold === 0n ? '. The call does not set a maximum rate.' : ` and gives at most ${limitText} per ${amountText}.`)
  } else {
    node.title =
      `${actor} fills a 1inch limit order. ${actor} gives at most ${amountText}` +
      (tt.threshold === 0n ? '. The call does not set a minimum rate.' : ` and receives at least ${limitText} per ${amountText}.`)
  }
  const amountRow = {
    label: tt.isMakingAmount ? `${actor} receives at most` : `${actor} gives at most`,
    value: readableAmount(ctx.network, amountAsset, amount),
  }
  const rateRow = {
    label: tt.isMakingAmount ? 'Maximum rate' : 'Minimum rate',
    value:
      tt.threshold === 0n
        ? 'none'
        : `${readableAmount(ctx.network, limitAsset, tt.threshold)} per ${readableAmount(ctx.network, amountAsset, amount)}`,
  }
  const now = BigInt(Math.floor(Date.now() / 1000))
  const expired = mt.expiration !== 0n && mt.expiration < now
  const expires =
    mt.expiration === 0n
      ? 'never'
      : `${humanDate(mt.expiration)}${expired ? '. The date has passed. The 1inch router rejects the fill.' : ''}`
  let allowedTaker: Array<{ label: string; value: string }>
  if (mt.allowedSender === 0n) {
    allowedTaker = [{ label: 'Allowed taker', value: 'any address' }]
  } else if (ctx.executor && (BigInt(ctx.executor) & LOW_80) === mt.allowedSender) {
    allowedTaker = [{ label: 'Allowed taker', value: ctx.executor }]
  } else {
    allowedTaker = [
      { label: 'Allowed taker', value: `an address that ends in the 80 bits ${hex80(mt.allowedSender)}` },
      ...(ctx.executor
        ? [{ label: 'Note', value: `The address of ${subject} does not end in these bits. The 1inch router rejects the fill.` }]
        : []),
    ]
  }
  const receiverSymbol = knownToken(ctx.network, takerAsset) ? tokenName(ctx.network, takerAsset) : 'Taker asset'
  node.rows = [
    ...senderRows(ctx),
    amountRow,
    rateRow,
    { label: 'Expires', value: expires },
    ...allowedTaker,
    ...(order.receiver !== 0n ? [{ label: `${receiverSymbol} recipient`, value: receiver }] : []),
    ...(mt.hasExtension ? [{ label: 'Extension', value: 'present. The maker defines extra logic for the fill.' }] : []),
    ...(mt.preInteraction ? [{ label: 'Pre-interaction', value: 'present. The 1inch router calls a maker contract before the transfers.' }] : []),
    ...(mt.postInteraction ? [{ label: 'Post-interaction', value: 'present. The 1inch router calls a maker contract after the transfers.' }] : []),
    ...(mt.usePermit2 ? [{ label: 'Permit2', value: 'set. The 1inch router transfers the maker asset with Permit2.' }] : []),
    ...(mt.unwrapWeth ? [{ label: 'Unwrap WETH', value: 'set. The maker receives ETH in place of WETH.' }] : []),
    ...(mt.needCheckEpochManager ? [{ label: 'Epoch check', value: "set. The 1inch router checks the order's epoch for the maker." }] : []),
    ...(takerExtras.length > 0 ? [{ label: 'Fill options', value: takerExtras.join(', ') }] : []),
    ...highBitNotes.map(note => ({ label: 'Note', value: note })),
  ]
  node.detailRows = [
    { label: 'Whole order, maker gives', value: readableAmount(ctx.network, makerAsset, order.makingAmount) },
    { label: 'Whole order, maker receives', value: readableAmount(ctx.network, takerAsset, order.takingAmount) },
    ...(order.receiver === 0n ? [{ label: `${receiverSymbol} recipient`, value: 'the maker' }] : []),
    { label: 'Partial fills', value: mt.noPartialFills ? 'not allowed' : 'allowed' },
    { label: 'Multiple fills', value: mt.allowMultipleFills ? 'allowed' : 'not allowed' },
    ...(mt.hasExtension ? [] : [{ label: 'Extension', value: 'none' }]),
    ...(mt.preInteraction ? [] : [{ label: 'Pre-interaction', value: 'none' }]),
    ...(mt.postInteraction ? [] : [{ label: 'Post-interaction', value: 'none' }]),
  ]
  // The maker's signature, recovered by resolveTypedSignatures.
  const vs = decoded.functionName === 'fillOrder' ? BigInt(decoded.args[2]) : 0n
  node.typedSignature = {
    format: ONEINCH_ORDER_V6_FORMAT_ID,
    verifyingContract: ONEINCH_ROUTER_V6_ADDRESS,
    message: {
      salt: order.salt,
      maker,
      receiver,
      makerAsset,
      takerAsset,
      makingAmount: order.makingAmount,
      takingAmount: order.takingAmount,
      makerTraits: order.makerTraits,
    },
    signature:
      decoded.functionName === 'fillOrder'
        ? (concat([
            decoded.args[1],
            toHex(vs & ((1n << 255n) - 1n), { size: 32 }),
            vs >> 255n === 0n ? '0x1b' : '0x1c',
          ]) as Hex)
        : null,
    claimedSigner: maker,
    contractSigner: decoded.functionName === 'fillContractOrder',
  }

  return withReencode(node, ONEINCH_ROUTER_V6_ABI, decoded.functionName, decoded.args, call.data)
}
