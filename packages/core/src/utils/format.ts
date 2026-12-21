/**
 * Formatting utilities
 * Port of format_hash() from safe_hashes.sh (line 480-485)
 */

import type { Hash } from 'viem'

/**
 * Format hash to match Ledger display style:
 * - Lowercase `0x` prefix
 * - Uppercase hex digits
 *
 * @example
 * formatHash('0x57f5c1a8390932d29f5aa6e321a2e689c483a728fa5bccfc4ac7becb91239801')
 * // => '0x57F5C1A8390932D29F5AA6E321A2E689C483A728FA5BCCFC4AC7BECB91239801'
 */
export function formatHash(hash: Hash): string {
  if (!hash.startsWith('0x')) {
    throw new Error('Hash must start with 0x prefix')
  }

  const prefix = hash.slice(0, 2).toLowerCase() // '0x'
  const rest = hash.slice(2).toUpperCase() // hex digits

  return prefix + rest
}
