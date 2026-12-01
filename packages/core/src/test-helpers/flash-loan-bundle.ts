/**
 * Synthetic calls for the decoder tests and the example fixtures.
 *
 * - `buildBundle`: one minimal Bundler3 bundle. It takes a flash loan through
 *   GeneralAdapter1, sends the loan to the Safe, runs an embedded Safe
 *   transaction that makes one plain token transfer, and pulls the repayment.
 * - `buildOneInchFill`: a 1inch AggregationRouterV6 fill on its own.
 * - `buildPsmCall`: a UsdsPsmWrapper call on its own.
 *
 * Every Safe, key, order and amount is synthetic. Not compiled into the
 * package. See tsconfig.json.
 */

import type { Address, Hex } from 'viem'
import { concat, encodeAbiParameters, encodeFunctionData, encodePacked, getAddress, keccak256, pad, parseAbi, parseSignature, toHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { calculateSafeTxHash } from '../hash/calculator.js'
import { BUNDLER3_ABI, BUNDLER3_ADDRESS, GENERAL_ADAPTER1_ABI, GENERAL_ADAPTER1_ADDRESS } from '../decoders/morpho-bundler3.js'
import { ONEINCH_ROUTER_V6_ABI, ONEINCH_ROUTER_V6_ADDRESS, ONEINCH_ROUTER_V6_DOMAIN, type LimitOrder } from '../decoders/oneinch-router.js'
import { USDS_PSM_WRAPPER_ABI, USDS_PSM_WRAPPER_GEM, USDS_PSM_WRAPPER_USDS } from '../decoders/usds-psm-wrapper.js'
import { SAFE_EXEC_TRANSACTION_ABI } from '../decoders/safe-exec.js'
import { ERC20_ABI } from '../decoders/erc20.js'
import { MULTISEND_CALL_ONLY } from '../security/constants.js'

export const SYNTHETIC_SAFE: Address = getAddress('0x5afe5afe5afe5afe5afe5afe5afe5afe5afe5afe')
export const OWNER_KEYS: Hex[] = [
  '0x1111111111111111111111111111111111111111111111111111111111111111',
  '0x2222222222222222222222222222222222222222222222222222222222222222',
]
export const OTHER_KEY: Hex = '0x4444444444444444444444444444444444444444444444444444444444444444'
export const MAKER_KEY: Hex = '0x5555555555555555555555555555555555555555555555555555555555555555'
export const MAKER: Address = privateKeyToAccount(MAKER_KEY).address

export const USDC: Address = USDS_PSM_WRAPPER_GEM
export const USDS: Address = USDS_PSM_WRAPPER_USDS
export const DAI: Address = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
/** A synthetic recipient. */
export const RECIPIENT: Address = getAddress('0x7ec1000000000000000000000000000000000001')

const MULTISEND = MULTISEND_CALL_ONLY[0]
const MULTISEND_ABI = parseAbi(['function multiSend(bytes transactions) payable'])
const ZERO: Address = '0x0000000000000000000000000000000000000000'

const CALL_TUPLE = [
  {
    type: 'tuple[]',
    components: [
      { name: 'to', type: 'address' },
      { name: 'data', type: 'bytes' },
      { name: 'value', type: 'uint256' },
      { name: 'skipRevert', type: 'bool' },
      { name: 'callbackHash', type: 'bytes32' },
    ],
  },
] as const

/** No partial fills (255), single fill, expiry in bits 80 to 119, allowed taker in bits 0 to 79. */
export function makerTraitsFor(
  taker: Address,
  expiry: bigint,
  flags: { noPartial?: boolean; multiple?: boolean; extra?: bigint } = {}
): bigint {
  let traits = (expiry & ((1n << 40n) - 1n)) << 80n
  traits |= BigInt(taker) & ((1n << 80n) - 1n)
  if (flags.noPartial ?? true) traits |= 1n << 255n
  if (flags.multiple) traits |= 1n << 254n
  if (flags.extra) traits |= flags.extra
  return traits
}

/** 2030-01-01T00:00:00Z. */
export const FUTURE_EXPIRY = 1893456000n

function withTrailing(data: Hex, trailing: Hex | undefined): Hex {
  return trailing ? (concat([data, trailing]) as Hex) : data
}

/** Pack calls into a MultiSend batch. */
export function multiSendData(entries: Array<{ to: Address; data: Hex; value?: bigint; operation?: number }>): Hex {
  const packed = concat(
    entries.map(e =>
      encodePacked(
        ['uint8', 'address', 'uint256', 'uint256', 'bytes'],
        [e.operation ?? 0, e.to, e.value ?? 0n, BigInt((e.data.length - 2) / 2), e.data]
      )
    )
  )
  return encodeFunctionData({ abi: MULTISEND_ABI, functionName: 'multiSend', args: [packed] })
}

export interface OneInchFillOptions {
  chainId?: number
  taker?: Address
  makerTraits?: bigint
  takerTraits?: bigint
  makingAmount?: bigint
  takingAmount?: bigint
  contractOrder?: boolean
  /** Sign the order with this key instead of the maker's. */
  signerKey?: Hex
  trailing?: Hex
}

/** A 1inch AggregationRouterV6 fill on its own: the maker gives USDC, the taker gives DAI. */
export async function buildOneInchFill(options: OneInchFillOptions = {}): Promise<{ to: Address; data: Hex; order: LimitOrder }> {
  const chainId = options.chainId ?? 1
  const makingAmount = options.makingAmount ?? 250_000_000_000n // 250,000 USDC
  const takingAmount = options.takingAmount ?? 250_500n * 10n ** 18n // 250,500 DAI
  const order: LimitOrder = {
    salt: 0x5a17n,
    maker: BigInt(MAKER),
    receiver: 0n,
    makerAsset: BigInt(USDC),
    takerAsset: BigInt(DAI),
    makingAmount,
    takingAmount,
    makerTraits: options.makerTraits ?? makerTraitsFor(options.taker ?? SYNTHETIC_SAFE, FUTURE_EXPIRY),
  }
  const signature = await privateKeyToAccount(options.signerKey ?? MAKER_KEY).signTypedData({
    domain: { ...ONEINCH_ROUTER_V6_DOMAIN, chainId, verifyingContract: ONEINCH_ROUTER_V6_ADDRESS },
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
    message: {
      salt: order.salt,
      maker: MAKER,
      receiver: ZERO,
      makerAsset: USDC,
      takerAsset: DAI,
      makingAmount,
      takingAmount,
      makerTraits: order.makerTraits,
    },
  })
  const { r, s, yParity } = parseSignature(signature)
  const vs = toHex(BigInt(s) | (BigInt(yParity ?? 0) << 255n), { size: 32 })
  const takerTraits = options.takerTraits ?? makingAmount
  const data = options.contractOrder
    ? encodeFunctionData({ abi: ONEINCH_ROUTER_V6_ABI, functionName: 'fillContractOrder', args: [order, signature, takingAmount, takerTraits] })
    : encodeFunctionData({ abi: ONEINCH_ROUTER_V6_ABI, functionName: 'fillOrder', args: [order, r, vs, takingAmount, takerTraits] })
  return { to: ONEINCH_ROUTER_V6_ADDRESS, data: withTrailing(data, options.trailing), order }
}

/** A UsdsPsmWrapper sellGem or buyGem on its own. */
export function buildPsmCall(functionName: 'sellGem' | 'buyGem' = 'sellGem', usr: Address = SYNTHETIC_SAFE, gemAmt = 75_000_000_000n): Hex {
  return encodeFunctionData({ abi: USDS_PSM_WRAPPER_ABI, functionName, args: [usr, gemAmt] })
}

/** A plain ERC-20 transfer. */
export function transferData(to: Address, amount: bigint): Hex {
  return encodeFunctionData({ abi: ERC20_ABI, functionName: 'transfer', args: [to, amount] })
}

export interface BundleOptions {
  safe?: Address
  chainId?: number
  version?: string
  nonce?: bigint
  /** Flash-loan amount, in USDC units. */
  loan?: bigint
  /** The embedded transaction's calls. One call is sent directly; several go through MultiSend. */
  embeddedCalls?: Array<{ to: Address; data: Hex; operation?: number }>
  /** The batch contract the embedded transaction delegatecalls. Defaults to MultiSendCallOnly. */
  batchContract?: Address
  skipRevertOuter?: boolean
  callbackHash?: Hex
  execTarget?: Address
  safeTxGas?: bigint
  baseGas?: bigint
  gasPrice?: bigint
  gasToken?: Address
  refundReceiver?: Address
  /** Bundler3 Calls appended after the flash loan in the outer bundle. */
  extraOuterCalls?: Array<{ to: Address; data: Hex; value: bigint; skipRevert: boolean; callbackHash: Hex }>
  trailing?: { outer?: Hex; flashLoan?: Hex; callback?: Hex; exec?: Hex; transferOut?: Hex }
}

export interface BuiltBundle {
  safe: Address
  chainId: number
  version: string
  nonce: bigint
  outer: {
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
  /** The embedded transaction, nonce N + 1, with its signatures. */
  embedded: {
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
    signatures: Hex
  }
  embeddedSafeTxHash: Hex
  callback: Hex
}

/**
 * The minimal flash-loan bundle: flash loan, send the loan to the Safe, an
 * embedded Safe transaction that makes one plain transfer, pull the repayment.
 */
export async function buildBundle(options: BundleOptions = {}): Promise<BuiltBundle> {
  const safe = options.safe ?? SYNTHETIC_SAFE
  const chainId = options.chainId ?? 1
  const version = options.version ?? '1.3.0'
  const nonce = options.nonce ?? 40n
  const loan = options.loan ?? 100_000_000_000n // 100,000 USDC
  const execTarget = options.execTarget ?? safe

  const calls = options.embeddedCalls ?? [{ to: DAI, data: transferData(RECIPIENT, 10n ** 18n) }]
  const single = calls.length === 1 && options.batchContract === undefined
  const embeddedFields = {
    to: single ? calls[0]!.to : (options.batchContract ?? MULTISEND),
    value: 0n,
    data: single ? calls[0]!.data : multiSendData(calls),
    operation: single ? 0 : 1,
    safeTxGas: options.safeTxGas ?? 0n,
    baseGas: options.baseGas ?? 0n,
    gasPrice: options.gasPrice ?? 0n,
    gasToken: options.gasToken ?? ZERO,
    refundReceiver: options.refundReceiver ?? ZERO,
  }
  const embeddedNonce = nonce + 1n
  const { safeTxHash } = calculateSafeTxHash(chainId, safe, { ...embeddedFields, nonce: embeddedNonce }, version)
  const signers = OWNER_KEYS.map(key => privateKeyToAccount(key)).sort((a, b) => (BigInt(a.address) < BigInt(b.address) ? -1 : 1))
  const signatures = concat(await Promise.all(signers.map(account => account.sign({ hash: safeTxHash }))))

  const exec = encodeFunctionData({
    abi: SAFE_EXEC_TRANSACTION_ABI,
    functionName: 'execTransaction',
    args: [
      embeddedFields.to,
      embeddedFields.value,
      embeddedFields.data,
      embeddedFields.operation,
      embeddedFields.safeTxGas,
      embeddedFields.baseGas,
      embeddedFields.gasPrice,
      embeddedFields.gasToken,
      embeddedFields.refundReceiver,
      signatures,
    ],
  })

  const zero32 = pad('0x00')
  const callback = withTrailing(
    encodeAbiParameters(CALL_TUPLE, [
      [
        {
          to: GENERAL_ADAPTER1_ADDRESS,
          data: withTrailing(
            encodeFunctionData({ abi: GENERAL_ADAPTER1_ABI, functionName: 'erc20Transfer', args: [USDC, safe, loan] }),
            options.trailing?.transferOut
          ),
          value: 0n,
          skipRevert: false,
          callbackHash: zero32,
        },
        { to: execTarget, data: withTrailing(exec, options.trailing?.exec), value: 0n, skipRevert: false, callbackHash: zero32 },
        {
          to: GENERAL_ADAPTER1_ADDRESS,
          data: encodeFunctionData({ abi: GENERAL_ADAPTER1_ABI, functionName: 'erc20TransferFrom', args: [USDC, GENERAL_ADAPTER1_ADDRESS, loan] }),
          value: 0n,
          skipRevert: false,
          callbackHash: zero32,
        },
      ],
    ]),
    options.trailing?.callback
  )

  const flashLoan = withTrailing(
    encodeFunctionData({ abi: GENERAL_ADAPTER1_ABI, functionName: 'morphoFlashLoan', args: [USDC, loan, callback] }),
    options.trailing?.flashLoan
  )
  const outerData = withTrailing(
    encodeFunctionData({
      abi: BUNDLER3_ABI,
      functionName: 'multicall',
      args: [
        [
          {
            to: GENERAL_ADAPTER1_ADDRESS,
            data: flashLoan,
            value: 0n,
            skipRevert: options.skipRevertOuter ?? false,
            callbackHash: options.callbackHash ?? keccak256(callback),
          },
          ...(options.extraOuterCalls ?? []),
        ],
      ],
    }),
    options.trailing?.outer
  )

  return {
    safe,
    chainId,
    version,
    nonce,
    outer: {
      to: BUNDLER3_ADDRESS,
      value: '0',
      data: outerData,
      operation: 0,
      safeTxGas: '0',
      baseGas: '0',
      gasPrice: '0',
      gasToken: ZERO,
      refundReceiver: ZERO,
      nonce: nonce.toString(),
    },
    embedded: {
      to: embeddedFields.to,
      value: '0',
      data: embeddedFields.data,
      operation: embeddedFields.operation,
      safeTxGas: embeddedFields.safeTxGas.toString(),
      baseGas: embeddedFields.baseGas.toString(),
      gasPrice: embeddedFields.gasPrice.toString(),
      gasToken: embeddedFields.gasToken,
      refundReceiver: embeddedFields.refundReceiver,
      nonce: embeddedNonce.toString(),
      signatures,
    },
    embeddedSafeTxHash: safeTxHash,
    callback,
  }
}
