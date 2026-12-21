/**
 * The administration calls that SPBEAM and StUsdsRateSetter share:
 * `rely`, `deny`, `kiss`, `diss`, `file(bytes32,uint256)` and
 * `file(bytes32,bytes32,uint256)`.
 *
 * Both contracts have the same shape. The facts below are from the sources
 * verified on Sourcify:
 *
 * - `src/SPBEAM.sol`, SPBEAM 0x36B072ed8AFE665E3Aa6DaBa79Decbec63752b22,
 *   exact match. `Cfg` min, max and step are in basis points (lines 51 to 56,
 *   compared with `bps` at lines 289, 290 and 311). `tau` is in seconds
 *   (line 89, `block.timestamp >= tau + toc` at line 275). `toc` is a Unix
 *   time (line 91). Module-wide `file` accepts bad, tau and toc and reverts
 *   on any other value (lines 205 to 217). Per-id `file` accepts min, max and
 *   step and reverts on any other value (lines 239 to 249).
 * - `src/StUsdsRateSetter.sol`, StUsdsRateSetter
 *   0x30784615252B13E1DbE2bDf598627eaC297Bf4C5, match. `Cfg` min, max and step
 *   are in basis points (line 51, compared with `bps` at lines 165, 166 and
 *   176). `tau` is in seconds (line 47, line 185). `toc` is a Unix time
 *   (line 48). `maxLine` is RAD, 45 decimals (line 44, `data >= RAD` at
 *   line 135). `maxCap` is wad, 18 decimals (line 45). Module-wide `file`
 *   accepts bad, tau, toc, maxLine and maxCap (lines 124 to 140). Per-id
 *   `file` accepts min, max and step (lines 151 to 159).
 *
 * Output states what the calldata says. It does not predict what the contract
 * does, such as a revert. The source facts above fix the units only.
 *
 * Every title starts "The sender". The call-tree dispatcher names the sender,
 * for example "The Safe". A title never carries a hex value: an address or a
 * bytes32 that is not ASCII goes in a row.
 */

import type { Address, Hex } from 'viem'
import { formatUnitsLoose } from '../utils/units.js'
import type { DecodedFunction } from './types.js'
import { bytes32Text, type Row } from './sky-common.js'

/** How the titles of one contract name it. */
export interface RateSetterModule {
  /** The contract in a sentence: "SPBEAM" or "the stUSDS rate setter". */
  name: string
  /** Its set calls in a sentence: "SPBEAM set calls". */
  setCalls: string
  /** The contract as an adjective, in "X is not a known SPBEAM parameter". */
  paramOwner: string
  /** The module-wide `file` parameters the contract accepts. Any other reverts. */
  globalParams: readonly string[]
}

/**
 * A row stating that the parameter of a call is not one the contract defines.
 * It states what the calldata says. It does not predict what the contract
 * does with it.
 */
function unknownParameterRows(module: RateSetterModule, whatText: string | undefined): Row[] {
  if (whatText) return [{ label: 'Parameter', value: `${whatText} is not a known ${module.paramOwner} parameter.` }]
  return [{ label: 'Parameter name', value: `The bytes32 is not ASCII text. It is not a known ${module.paramOwner} parameter.` }]
}

/** Per-id `file` parameters, in basis points, and how a sentence names each. */
const BOUNDS: Record<string, string> = {
  min: 'minimum',
  max: 'maximum',
  step: 'maximum step',
}

/** An integer with thousands separators. */
export function grouped(value: bigint): string {
  return value.toLocaleString('en-US')
}

/** A fixed-point amount as USDS, exactly, with thousands separators. */
export function usdsAmount(raw: bigint, decimals: number): string {
  return `${formatUnitsLoose(raw, decimals, { group: true })} USDS`
}

/** A Unix time with its UTC date, or the integer alone when it is out of range. */
export function unixTime(value: bigint): string {
  const ms = Number(value) * 1000
  if (!Number.isFinite(ms) || ms > 8.64e15) return `${value.toString()} (Unix time)`
  return `${value.toString()} (${new Date(ms).toISOString()})`
}

/** `rely(address)` and `deny(address)`. */
export function describeWardChange(module: RateSetterModule, name: 'rely' | 'deny', usr: Address): DecodedFunction {
  return {
    name,
    signature: `${name}(address)`,
    parameters: [{ name: 'usr', type: 'address', value: usr }],
    title:
      name === 'rely'
        ? `The sender grants admin rights over ${module.name} to the address in the Address row.`
        : `The sender removes admin rights over ${module.name} from the address in the Address row.`,
    rows: [{ label: 'Address', value: usr }],
    explanation: '',
    riskLevel: 'low',
  }
}

/** `kiss(address)` and `diss(address)`. */
export function describeBudChange(module: RateSetterModule, name: 'kiss' | 'diss', usr: Address): DecodedFunction {
  return {
    name,
    signature: `${name}(address)`,
    parameters: [{ name: 'usr', type: 'address', value: usr }],
    title:
      name === 'kiss'
        ? `The sender allows the address in the Address row to call set on ${module.name}.`
        : `The sender stops the address in the Address row from calling set on ${module.name}.`,
    rows: [{ label: 'Address', value: usr }],
    explanation: '',
    riskLevel: 'low',
  }
}

/** `file(bytes32 id, bytes32 what, uint256 data)`: one bound of one rate. */
export function describeFileById(module: RateSetterModule, id: Hex, what: Hex, data: bigint): DecodedFunction {
  const idText = bytes32Text(id)
  const whatText = bytes32Text(what)
  const rows: Row[] = []
  if (!idText) rows.push({ label: 'Id', value: id })
  if (!whatText) rows.push({ label: 'Parameter', value: what })
  const idName = idText ?? 'the id in the Id row'
  const bound = whatText ? BOUNDS[whatText] : undefined

  let title: string
  if (bound) {
    title = `The sender sets the ${bound} for ${idName} in ${module.name} to ${grouped(data)} bps.`
  } else {
    title = `The sender sets the parameter ${whatText ?? 'in the Parameter row'} for ${idName} in ${module.name}.`
    rows.push({ label: 'Value', value: data.toString() }, ...unknownParameterRows(module, whatText))
  }

  return {
    name: 'file',
    signature: 'file(bytes32,bytes32,uint256)',
    parameters: [
      { name: 'id', type: 'bytes32', value: id },
      { name: 'what', type: 'bytes32', value: what },
      { name: 'data', type: 'uint256', value: data },
    ],
    title,
    rows,
    explanation: '',
    riskLevel: 'low',
  }
}

/** `file(bytes32 what, uint256 data)`: one module-wide parameter. */
export function describeFileGlobal(module: RateSetterModule, what: Hex, data: bigint): DecodedFunction {
  const whatText = bytes32Text(what)
  const accepted = whatText !== undefined && module.globalParams.includes(whatText)
  const rows: Row[] = []
  let title: string

  if (accepted && whatText === 'bad' && (data === 0n || data === 1n)) {
    title = data === 1n ? `The sender halts ${module.name}.` : `The sender resumes ${module.name}.`
  } else if (accepted && whatText === 'bad') {
    title = `The sender sets the parameter bad in ${module.name}.`
    rows.push({ label: 'Value', value: `${data.toString()}. A halt flag is 0 or 1.` })
  } else if (accepted && whatText === 'tau') {
    title = `The sender sets the minimum time between ${module.setCalls} to ${grouped(data)} seconds.`
  } else if (accepted && whatText === 'toc') {
    title = `The sender sets the time of the last set call on ${module.name}.`
    rows.push({ label: 'Value', value: unixTime(data) })
  } else if (accepted && whatText === 'maxLine') {
    title = `The sender sets the maximum debt ceiling for ${module.setCalls} to ${usdsAmount(data, 45)}.`
    rows.push({ label: 'Value (RAD, 45 decimals)', value: data.toString() })
  } else if (accepted && whatText === 'maxCap') {
    title = `The sender sets the maximum supply cap for ${module.setCalls} to ${usdsAmount(data, 18)}.`
    rows.push({ label: 'Value (wad, 18 decimals)', value: data.toString() })
  } else {
    if (!whatText) rows.push({ label: 'Parameter', value: what })
    title = `The sender sets the parameter ${whatText ?? 'in the Parameter row'} in ${module.name}.`
    rows.push({ label: 'Value', value: data.toString() }, ...unknownParameterRows(module, whatText))
  }

  return {
    name: 'file',
    signature: 'file(bytes32,uint256)',
    parameters: [
      { name: 'what', type: 'bytes32', value: what },
      { name: 'data', type: 'uint256', value: data },
    ],
    title,
    rows,
    explanation: '',
    riskLevel: 'low',
  }
}

