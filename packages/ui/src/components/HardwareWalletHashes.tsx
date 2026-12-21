/**
 * Hardware wallet verification: the values a signer compares before signing.
 *
 * One layout for every device. SafeTxHashDerivation lays out the values in
 * the order a device shows them and shows how each derives from the previous
 * ones. A device shows the chain ID, the verifying contract, the message hash
 * and, on some devices, the domain hash. A device does not show the
 * safeTxHash. Safe's Hashes tab does, and on the queued page the Safe API
 * reports it.
 */

import type { SafeTxHashResult } from '@shield3/sky-safe-core';
import type { HashCheck } from '../analysis/TransactionReview';
import { HashCaseToggle } from './HashHex';
import { NestedSafeHashes } from './NestedSafeHashes';
import { DerivationTag, SafeTxHashDerivation } from './SafeTxHashDerivation';

/** The sentence that reports a safeTxHash mismatch, in the summary and in this section. */
export const SAFE_TX_HASH_MISMATCH =
  'The Safe API reports a different safeTxHash for this transaction. This can be a sign of tampering. Do not sign this transaction.';

/**
 * Queued page only: whether the computed safeTxHash differs from the one the
 * Safe API reported. Proposer mode has nothing to compare with until the
 * transaction exists, so it never mismatches.
 */
export function safeTxHashMismatch(hashes: SafeTxHashResult, hashCheck: HashCheck): boolean {
  return hashCheck.kind === 'queued' && hashes.safeTxHash !== hashCheck.apiSafeTxHash;
}

export function HardwareWalletHashes({
  network,
  chainId,
  safeAddress,
  version,
  hashes,
  hashCheck,
}: {
  network: string;
  chainId: number;
  safeAddress: string;
  version: string;
  hashes: SafeTxHashResult;
  hashCheck: HashCheck;
}) {
  // Queued page only: the computed hash against the one the Safe API reported.
  // Proposer mode has nothing to compare with until the transaction exists.
  const mismatch = safeTxHashMismatch(hashes, hashCheck);
  const hashesMatch = hashCheck.kind === 'queued' && !mismatch;

  return (
    <div className="border-2 border-blue-300 rounded-lg overflow-hidden">
      <div className="bg-blue-50 p-4 border-b-2 border-blue-300 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-blue-900 mb-1">Hardware Wallet Verification</h3>
          <p className="text-sm text-blue-800">If any value differs, do not sign.</p>
        </div>
        <HashCaseToggle />
      </div>

      <div className="px-3 py-4 sm:p-6 space-y-6">
        <SafeTxHashDerivation
          network={network}
          chainId={chainId}
          safeAddress={safeAddress}
          version={version}
          hashes={hashes}
          safeTxHashTag={
            hashCheck.kind === 'proposal' ? (
              <DerivationTag>Compare with Safe&apos;s Hashes tab</DerivationTag>
            ) : hashesMatch ? (
              <DerivationTag tone="green">Matches the Safe API</DerivationTag>
            ) : undefined
          }
        >
          {mismatch && (
            <div role="alert" className="mt-3 bg-red-50 border-2 border-red-300 rounded-lg p-4">
              <p className="font-semibold text-red-900">The Safe API reports a different safeTxHash for this transaction.</p>
              <p className="text-sm text-red-900 mt-1">This can be a sign of tampering.</p>
              <p className="text-sm text-red-900 mt-1">Do not sign this transaction.</p>
            </div>
          )}
        </SafeTxHashDerivation>

        {/* An owner that is itself a Safe signs a different transaction, its
            own approveHash call, so its signers verify different hashes.
            Optional and collapsed: most Safes have no nested owner. The parent
            hash passed in is the one computed above. On the queued page it is
            gated on matching the API. In proposer mode there is no API hash
            yet, and the person compares the computed one with Safe's Hashes
            tab. */}
        <NestedSafeHashes
          network={network}
          chainId={chainId}
          parentSafeAddress={safeAddress}
          computedParentSafeTxHash={hashCheck.kind === 'proposal' || hashesMatch ? hashes.safeTxHash : null}
        />
      </div>
    </div>
  );
}
