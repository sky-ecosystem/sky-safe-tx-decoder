/**
 * Custom decoder for the Sky PAS Configurator
 * (Parallelized Allocation System, the cBEAM entry point)
 *
 * Contract: 0xb7E61Df6CAb0A51E9A5dab1A7DD3f942dDe5b929 (Ethereum mainnet)
 *
 * Why this decoder exists: not because no ABI is available. The Configurator is
 * verified on Sourcify, so the Sourcify fallback already decodes it in the web
 * UI with correct types and correct values. What that decoding cannot give a
 * signer is meaning. A raw `setRateLimit` renders a 32-byte keccak hash where
 * the signer needs the name of a rate limit, a bare integer where the signer
 * needs an amount, a per-second refill where the signer needs a per-day
 * figure, and 78 digits of `type(uint256).max` where the signer needs
 * "unlimited". The CLI has no Sourcify fallback, so there this decoder is also
 * the only path to any PAS decoding at all.
 *
 * The ABI below is transcribed from the source verified on Sourcify, exact
 * match on both creation and runtime bytecode, `src/Configurator.sol:
 * Configurator`, solc 0.8.24+commit.e11b9ed9, not a proxy. The deployed
 * contract exposes exactly two state-changing functions, and both are here. It
 * is pinned to one address on one network. This decoder never guesses an ABI
 * from a selector lookup, and every decode is re-encoded and compared against
 * the raw calldata before it is returned.
 *
 * Output uses the plain-language format: a title, labeled rows and details.
 *
 * What this decoder does not do: claim whether a call raises or lowers a
 * limit. That depends on the limit's current on-chain value, which is not in
 * the calldata, and a decrease is the case PAS permits without a ceiling or a
 * cooldown. The decoder states the values and names the reads that settle it.
 *
 * Source: https://github.com/sky-ecosystem/pas
 */

import type { Address, Hex } from 'viem'
import { decodeFunctionData, keccak256, parseAbi } from 'viem'
import type { CustomDecoder, DecodedFunction, DecodedTransactionData } from './types.js'
import { checkReencode, singleCallResult, type Row } from './sky-common.js'
import {
  isUnlimitedAmount,
  rateLimitAmountText,
  rateLimitPerDayText,
  rateLimitPerSecondText,
  resolveRateLimitKey,
  type KeyOperandCandidate,
} from './pas-common.js'
import { contractName } from './tree-common.js'
import { CONTRACTS_BY_NETWORK } from '../contracts/index.js'
import { decodePauControllerCall } from './pau-agent.js'
import { findPauControllerTable, pauFrozenTableCaveat, type PauControllerTable } from './pau-common.js'
import { PAU_DISPATCH_TABLES } from './pau-dispatch-table.js'

/** The PAS Configurator on Ethereum mainnet. */
export const PAS_CONFIGURATOR_ADDRESS: Address = '0xb7E61Df6CAb0A51E9A5dab1A7DD3f942dDe5b929'

/** `callControllerAction(address,bytes)`. */
export const PAS_CALL_CONTROLLER_ACTION_SELECTOR = '0x7051c19c'

/**
 * The PAS BeamState the Configurator reads. `Configurator.beamState()` returns
 * this address, read on 2026-12-21. It is an immutable.
 */
export const PAS_BEAM_STATE: Address = '0x1A1879E66547F90bfF87D45A5b0335950E019E02'

/**
 * Configurator ABI — the two external state-changing functions.
 *
 * `zzz` and `beamState` are views and cannot appear in a Safe transaction, so
 * they are left out rather than padding the surface this decoder claims.
 */
export const PAS_CONFIGURATOR_ABI = parseAbi([
  'function setRateLimit(address rateLimits, bytes32 key, uint256 maxAmount, uint256 slope)',
  'function callControllerAction(address controller, bytes data)',
])

/**
 * Operand candidates for resolving address-scoped rate-limit keys.
 *
 * Drawn from this repository's own per-network contract registry, which is
 * reviewed, hardcoded, and identical for every user. Resolution recomputes the
 * keccak preimage for each candidate, so this list only bounds what *can* be
 * resolved — it can never cause a wrong name to be shown.
 */
function operandCandidates(network: string): KeyOperandCandidate[] {
  const contracts = CONTRACTS_BY_NETWORK[network] ?? []
  return contracts.map(contract => ({
    address: contract.address as Address,
    label: contract.label,
    // Carried so a key that denominates its amount in one of its operands can
    // scale it. The decimals come from this repository's hardcoded table, never
    // from a chain call.
    decimals: contract.decimals,
  }))
}

/**
 * PAS Configurator decoder
 */
export class PASConfiguratorDecoder implements CustomDecoder {
  readonly contractAddress: Address = PAS_CONFIGURATOR_ADDRESS
  readonly contractName = 'PAS Configurator'
  readonly network = 'ethereum'

  /**
   * The frozen PAU dispatch tables. A controller action to a PAU Controller in
   * these tables is decoded as the Controller receives it.
   */
  constructor(private readonly tables: readonly PauControllerTable[] = PAU_DISPATCH_TABLES) {}

  canDecode(to: Address, data: Hex): boolean {
    return to.toLowerCase() === this.contractAddress.toLowerCase() && data.length > 10
  }

  decode(data: Hex): DecodedTransactionData {
    const { functionName, args } = decodeFunctionData({
      abi: PAS_CONFIGURATOR_ABI,
      data,
    })

    const decodedArgs = (args ?? []) as readonly unknown[]
    const main = this.decodeFunction(functionName, decodedArgs)

    // Re-encode and byte-compare. viem's decoder ignores bytes appended past
    // the end of the encoded arguments, so without this check a transaction
    // carrying extra trailing calldata would render as a clean, ordinary call.
    const result = singleCallResult(main, checkReencode(PAS_CONFIGURATOR_ABI, functionName, decodedArgs, data))

    // A decoded controller action carries its inner call as a child. A
    // withheld decoding has no children: applyReencode removes them.
    const inner = result.main.children
    if (!inner || inner.length === 0) return result
    delete result.main.children
    if (inner.some(call => call.riskLevel === 'high')) result.main.riskLevel = 'high'
    const failures = inner.filter(call => call.reencodeFailure !== undefined).flatMap(call => call.warnings ?? [])
    const generalWarnings = [...new Set([...(result.generalWarnings ?? []), ...failures])]
    return {
      main: result.main,
      nested: inner,
      isMulticall: true,
      ...(generalWarnings.length > 0 ? { generalWarnings } : {}),
    }
  }

  getSupportedFunctions(): string[] {
    return ['setRateLimit', 'callControllerAction']
  }

  /**
   * Dispatch to the per-function decoder. The ABI holds only these functions,
   * so `decodeFunctionData` throws on any other selector.
   */
  private decodeFunction(functionName: string, args: readonly unknown[]): DecodedFunction {
    switch (functionName) {
      case 'setRateLimit':
        return this.decodeSetRateLimit(args)
      case 'callControllerAction':
        return this.decodeCallControllerAction(args)
      default:
        throw new Error(`PAS Configurator decoder has no case for ${functionName}`)
    }
  }

  /**
   * Decode setRateLimit(address rateLimits, bytes32 key, uint256 maxAmount, uint256 slope)
   *
   * The routine cBEAM operation. Configurator.sol lines 93 to 137: a key locked
   * unlimited accepts only `(type(uint256).max, 0)` and reverts with
   * `Configurator/unlimited-incorrect-params` otherwise. Any other key is
   * bounded by the BeamState ceiling, and an increase waits for the hop
   * cooldown.
   */
  private decodeSetRateLimit(args: readonly unknown[]): DecodedFunction {
    const [rateLimits, key, maxAmount, slope] = args as [Address, Hex, bigint, bigint]

    const resolved = resolveRateLimitKey(key, operandCandidates(this.network))
    // Taken from the resolution, not the definition: a key may denominate its
    // amount in one of its own operands (Basin counts units of `asset`), which
    // is only known once the operands have been recovered by preimage.
    const denomination = resolved?.denomination
    const unlimitedMax = isUnlimitedAmount(maxAmount)
    const warnings: string[] = []
    const rows: Row[] = []

    if (!resolved) {
      rows.push({ label: 'Key', value: key })
      warnings.push(
        '⚠️ The key in the Key row does not match a known rate limit. Match it against the rate-limit key ' +
          'registry before signing.'
      )
    } else {
      rows.push({ label: 'Governs', value: resolved.definition.summary })
      resolved.operandParts.forEach((part, i, all) => {
        rows.push({
          label: all.length > 1 ? `Scoped to (${i + 1} of ${all.length})` : 'Scoped to',
          value: part.address ?? part.label,
        })
      })
    }
    rows.push({ label: 'RateLimits contract', value: rateLimits })

    if (!denomination) {
      rows.push({ label: 'Unit', value: 'Raw integers. The calldata does not fix the decimals of this key.' })
    } else if (denomination.note) {
      rows.push({ label: 'Unit', value: denomination.note })
    }

    const name = resolved ? resolved.definition.name : 'in the Key row'
    // A zero slope states that the limit does not refill over time. Facets can
    // still restore capacity, for example on a withdrawal, so the sentence
    // names the time-based refill only. Unlimited with slope
    // 0 is the re-pin pair, where a refill has no meaning.
    const amount = rateLimitAmountText(maxAmount, denomination)
    const title =
      slope !== 0n
        ? `The sender sets the PAS rate limit ${name} to ${amount}, refilling ${rateLimitPerDayText(slope, denomination)}.`
        : unlimitedMax
          ? `The sender sets the PAS rate limit ${name} to ${amount}.`
          : `The sender sets the PAS rate limit ${name} to ${amount}. The limit does not refill over time.`

    return {
      name: 'setRateLimit',
      signature: 'setRateLimit(address,bytes32,uint256,uint256)',
      parameters: [
        { name: 'rateLimits', type: 'address', value: rateLimits },
        { name: 'key', type: 'bytes32', value: key },
        { name: 'maxAmount', type: 'uint256', value: maxAmount },
        { name: 'slope', type: 'uint256', value: slope },
      ],
      title,
      rows,
      detailRows: [
        ...(unlimitedMax ? [{ label: 'Maximum amount', value: 'type(uint256).max' }] : []),
        { label: 'Slope', value: rateLimitPerSecondText(slope, denomination) },
        {
          label: 'Ceiling and cooldown',
          value: 'Read getMaxChange, getHop and getInitRateLimits on the PAS BeamState.',
        },
        { label: 'PAS BeamState', value: PAS_BEAM_STATE },
      ],
      explanation: '',
      ...(warnings.length > 0 ? { warnings } : {}),
      riskLevel: warnings.length > 0 ? 'high' : 'low',
    }
  }

  /**
   * Decode callControllerAction(address controller, bytes data)
   *
   * Configurator.sol lines 139 to 145: the Configurator calls `controller`
   * with `data` by a plain CALL, after BeamState confirms the action hash,
   * `keccak256(data)`. The call sends no ETH.
   *
   * When `controller` is a PAU Controller in the frozen dispatch tables,
   * `data` is decoded exactly as the PAU decoder decodes a forwarded
   * Controller call, by `decodePauControllerCall`. The decoded call is a child
   * of this call, with its own title, rows, details, warnings and re-encode
   * check. It carries the frozen-table note. The web UI checks its selector
   * with the same `getDispatches` read as any other PAU call.
   *
   * For any other controller, `data` is not decoded, and a warning asks the
   * signer to decode it. The full calldata is in the Inner calldata row.
   */
  private decodeCallControllerAction(args: readonly unknown[]): DecodedFunction {
    const [controller, innerData] = args as [Address, Hex]

    const actionHash = keccak256(innerData)
    const hasSelector = innerData.length >= 10
    const label = contractName(controller, this.network)
    const table = findPauControllerTable(this.tables, controller)

    const warnings: string[] = []
    let children: DecodedFunction[] | undefined
    if (table) {
      const child = decodePauControllerCall(
        { network: this.network, tables: this.tables },
        controller,
        innerData,
        0n,
        'Inner call'
      )
      // The frozen-table note goes on a decoded call only. A Not decoded
      // call names the table in its own warning.
      if (child.name !== 'not decoded') {
        child.warnings = [...(child.warnings ?? []), pauFrozenTableCaveat(table.frozenAtDate)]
      }
      children = [child]
    } else {
      warnings.push('⚠️ Before signing, decode the inner calldata in the Inner calldata row.')
      if (!hasSelector) {
        warnings.push('⚠️ The inner calldata does not have a 4-byte selector. Confirm it is the staged action.')
      }
    }

    return {
      name: 'callControllerAction',
      signature: 'callControllerAction(address,bytes)',
      parameters: [
        { name: 'controller', type: 'address', value: controller },
        { name: 'data', type: 'bytes', value: innerData },
      ],
      title: `The sender runs a staged action on the ${label ?? 'controller in the Controller row'}.`,
      rows: [
        { label: 'Controller', value: controller },
        { label: 'Inner calldata', value: innerData },
      ],
      detailRows: [
        { label: 'Action hash', value: actionHash },
        { label: 'Inner selector', value: hasSelector ? innerData.slice(0, 10) : 'None' },
        {
          label: 'Authorization',
          value: 'Read isControllerActionEnabled(action hash, controller) on the PAS BeamState.',
        },
        { label: 'PAS BeamState', value: PAS_BEAM_STATE },
      ],
      explanation: '',
      ...(warnings.length > 0 ? { warnings } : {}),
      ...(children ? { children } : {}),
      riskLevel: warnings.length > 0 ? 'medium' : 'low',
    }
  }

}
