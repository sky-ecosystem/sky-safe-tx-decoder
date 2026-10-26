/**
 * Address Tagging Utilities
 *
 * Provides human-readable labels for known contract addresses.
 * Tags can come from two sources:
 *   - 'built-in':     hardcoded protocol/Safe contracts shipped with this library
 *   - 'address-book': loaded at runtime from a signer's CSV address book
 *
 * Both sources share the same underlying map. When both exist for the same
 * address, callers can use `getAddressTags()` to retrieve both and render
 * them together (see UI <Address> component).
 */

import type { Address } from 'viem'
import {
  MULTISEND_CALL_ONLY,
  SAFE_MIGRATION,
  SIGN_MESSAGE_LIB,
  TRUSTED_MODULES,
} from '../security/constants.js'

export type AddressTagSource = 'built-in' | 'address-book'
export type AddressBookStatus = 'active' | 'inactive'

/**
 * Which address-book feed an entry came from. Both feeds keep
 * source: 'address-book' — origin only records provenance for display, so
 * every existing consumer (address-book-check, badges) is unaffected.
 */
export type AddressBookOrigin = 'csv' | 'remote'

export interface AddressTag {
  label: string
  description: string
  category: 'safe-contract' | 'protocol' | 'token' | 'address-book' | 'other'
  source: AddressTagSource
  status?: AddressBookStatus
  verificationDate?: string
  /** Which address-book feed produced this tag. Absent for built-ins. */
  origin?: AddressBookOrigin
  /**
   * ISO 8601 UTC time of the latest change to a remote entry. Informational
   * only: no check reads it. Absent for CSV entries and built-ins.
   */
  lastChangedAt?: string
  /**
   * Set when the two address-book feeds disagree about this address. The
   * winning feed supplies the tag; this records what the other feed said so
   * the signer can be shown the disagreement instead of a single label they
   * cannot check.
   */
  conflict?: {
    otherLabel: string
    otherStatus: AddressBookStatus
    otherOrigin: AddressBookOrigin
  }
}

/**
 * Three buckets, each with independent lifecycle:
 *
 *   - CORE_BUILT_IN_TAGS:    chain-agnostic Safe protocol contracts
 *                            (MultiSendCallOnly etc.). Loaded at module init,
 *                            never cleared.
 *
 *   - NETWORK_BUILT_IN_TAGS: per-network contracts (WETH, USDC, USDS,
 *                            LockstakeEngine, etc.). Swapped by
 *                            loadNetworkContracts() when the UI navigates
 *                            between networks.
 *
 *   - ADDRESS_BOOK_TAGS:     entries loaded from a signer's CSV.
 *                            Cleared by clearAddressBookTags() / on unload.
 *
 * Lookup precedence (highest → lowest): address-book, network, core.
 * Both built-ins are surfaced together by getAddressTags() so the UI can show
 * "USDC · Vendor: Example Payments" when both apply.
 */
const CORE_BUILT_IN_TAGS = new Map<string, AddressTag>()
const NETWORK_BUILT_IN_TAGS = new Map<string, AddressTag>()
const ADDRESS_BOOK_TAGS = new Map<string, AddressTag>()

/**
 * Change tracking for the three buckets.
 *
 * A reader that renders from the registry (the UI address badge, the security
 * analysis) must run again whenever the registry changes. Every mutation below
 * increments `version`, so a reader can compare the version it last read with
 * the current one, and `subscribeAddressTags` tells a listener that it changed.
 *
 * Inside batchAddressTagChanges the version still moves on every mutation, but
 * listeners are told once, when the outermost batch ends. A full rebuild of
 * the address book is then one notification, not one per entry.
 */
let version = 0
let batchDepth = 0
let changedInBatch = false
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of [...listeners]) listener()
}

function changed(): void {
  version++
  if (batchDepth > 0) {
    changedInBatch = true
    return
  }
  notify()
}

/**
 * Current registry version. It increases on every registration, removal and
 * clear in any bucket, and never decreases. Two equal reads mean the registry
 * did not change between them.
 */
export function getAddressTagsVersion(): number {
  return version
}

/**
 * Call `listener` after every change to the registry (once per batch inside
 * {@link batchAddressTagChanges}). Returns the function that unsubscribes.
 * The signature matches React's useSyncExternalStore.
 */
export function subscribeAddressTags(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Run `fn` and notify listeners once at the end, if it changed the registry.
 * Batches nest; only the outermost one notifies. Listeners are notified even
 * when `fn` throws, so a reader never keeps a view of a half-applied change.
 */
export function batchAddressTagChanges(fn: () => void): void {
  batchDepth++
  try {
    fn()
  } finally {
    batchDepth--
    if (batchDepth === 0 && changedInBatch) {
      changedInBatch = false
      notify()
    }
  }
}

function registerCoreBuiltIn(address: string, tag: Omit<AddressTag, 'source'>): void {
  CORE_BUILT_IN_TAGS.set(address.toLowerCase(), { ...tag, source: 'built-in' })
  changed()
}

/**
 * Internal: register a network-specific built-in. Use loadNetworkContracts()
 * from contracts/index.ts rather than calling this directly.
 */
export function _registerNetworkBuiltIn(address: string, tag: Omit<AddressTag, 'source'>): void {
  NETWORK_BUILT_IN_TAGS.set(address.toLowerCase(), { ...tag, source: 'built-in' })
  changed()
}

/**
 * Internal: clear the per-network built-in bucket. Use clearNetworkContracts()
 * from contracts/index.ts rather than calling this directly.
 */
export function _clearNetworkBuiltIns(): void {
  NETWORK_BUILT_IN_TAGS.clear()
  changed()
}

// MultiSendCallOnly contracts
for (const addr of MULTISEND_CALL_ONLY) {
  registerCoreBuiltIn(addr, {
    label: 'MultiSendCallOnly',
    description: 'MultiSendCallOnly: Safe library that executes a batch of calls and rejects delegatecall entries.',
    category: 'safe-contract',
  })
}

// Safe Migration contracts
for (const addr of SAFE_MIGRATION) {
  registerCoreBuiltIn(addr, {
    label: 'SafeMigration',
    description: 'SafeMigration: Safe library that migrates a Safe to another Safe version.',
    category: 'safe-contract',
  })
}

// Sign Message Library contracts
for (const addr of SIGN_MESSAGE_LIB) {
  registerCoreBuiltIn(addr, {
    label: 'SignMessageLib',
    description: 'SignMessageLib: Safe library that signs off-chain messages.',
    category: 'safe-contract',
  })
}

// Trusted modules
for (const addr of TRUSTED_MODULES) {
  registerCoreBuiltIn(addr, {
    label: 'Allowance Module',
    description: 'Allowance Module: Safe module that sets spending limits.',
    category: 'safe-contract',
  })
}

// Burn addresses — chain-agnostic. Tokens sent here are unrecoverable.
// Tagging them so signers see the label rather than an "unknown address" tint,
// and so the address-book check classifies them as known rather than warning.
registerCoreBuiltIn('0x0000000000000000000000000000000000000000', {
  label: 'Burn Address',
  description: 'Burn Address: zero address. Tokens sent to the zero address are permanently destroyed.',
  category: 'other',
})
registerCoreBuiltIn('0x000000000000000000000000000000000000dEaD', {
  label: 'Burn Address',
  description: 'Burn Address: "dEaD" burn address. Tokens sent to the burn address are permanently destroyed.',
  category: 'other',
})

// Network-specific contracts (USDC, WETH, LockstakeEngine, ...) live in
// packages/core/src/contracts/<network>.ts and are loaded via
// loadNetworkContracts() from contracts/index.ts.

/**
 * Get the highest-precedence tag for an address.
 *
 * Precedence (highest → lowest): address-book, network built-in, core built-in.
 * Use {@link getAddressTags} for combined rendering of all matches.
 */
export function getAddressTag(address: Address): AddressTag | undefined {
  const key = address.toLowerCase()
  return (
    ADDRESS_BOOK_TAGS.get(key) ??
    NETWORK_BUILT_IN_TAGS.get(key) ??
    CORE_BUILT_IN_TAGS.get(key)
  )
}

/**
 * Get all tags registered for an address. Render order: core built-in,
 * network built-in, address-book. Any subset may match.
 */
export function getAddressTags(address: Address): AddressTag[] {
  const key = address.toLowerCase()
  const tags: AddressTag[] = []
  const core = CORE_BUILT_IN_TAGS.get(key)
  if (core) tags.push(core)
  const network = NETWORK_BUILT_IN_TAGS.get(key)
  if (network) tags.push(network)
  const book = ADDRESS_BOOK_TAGS.get(key)
  if (book) tags.push(book)
  return tags
}

export function hasAddressTag(address: Address): boolean {
  const key = address.toLowerCase()
  return (
    CORE_BUILT_IN_TAGS.has(key) ||
    NETWORK_BUILT_IN_TAGS.has(key) ||
    ADDRESS_BOOK_TAGS.has(key)
  )
}

/**
 * Register a tag at runtime. Address-book entries should pass
 * source: 'address-book' so they can be cleared independently. For
 * network-specific contracts use loadNetworkContracts() from
 * contracts/index.ts — calling this with source: 'built-in' puts the tag
 * in the core bucket that is never cleared by network swaps.
 */
export function registerAddressTag(address: Address, tag: AddressTag): void {
  const key = address.toLowerCase()
  if (tag.source === 'address-book') {
    ADDRESS_BOOK_TAGS.set(key, tag)
  } else {
    CORE_BUILT_IN_TAGS.set(key, tag)
  }
  changed()
}

/**
 * Remove a single address-book entry. Built-ins are not affected.
 */
export function unregisterAddressBookTag(address: Address): void {
  ADDRESS_BOOK_TAGS.delete(address.toLowerCase())
  changed()
}

/**
 * Remove all address-book entries. Built-ins are not affected.
 */
export function clearAddressBookTags(): void {
  ADDRESS_BOOK_TAGS.clear()
  changed()
}

export function getAllAddressTags(): Array<[Address, AddressTag]> {
  const out: Array<[Address, AddressTag]> = []
  for (const [k, v] of CORE_BUILT_IN_TAGS) out.push([k as Address, v])
  for (const [k, v] of NETWORK_BUILT_IN_TAGS) out.push([k as Address, v])
  for (const [k, v] of ADDRESS_BOOK_TAGS) out.push([k as Address, v])
  return out
}

/**
 * Iterate just the address-book entries (for the browse panel).
 */
export function getAddressBookEntries(): Array<[Address, AddressTag]> {
  return Array.from(ADDRESS_BOOK_TAGS.entries()) as Array<[Address, AddressTag]>
}
