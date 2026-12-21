/**
 * The hashes of one Safe transaction, in the order a hardware wallet shows
 * them, laid out to show the EIP-712 derivation:
 *
 *   chain ID + verifying contract  ->  domain hash
 *   domain hash + message hash     ->  safeTxHash
 *
 * Every label and value box shares one left edge and one width, so the eye
 * finds the edge once. Grouping is not shown by indenting. A band with a thin
 * left rule spans the values a device shows. Inside it, a lighter band marks
 * the chain ID and the verifying contract. The bands reach out with negative
 * margins and pad back in, and the rules are inset shadows, so neither moves
 * the content edge. Each arrow sits on the shared edge, directly under the
 * band it comes from.
 *
 * The chain ID shows only when the Safe version's domain includes chainId
 * (1.3.0 and later). Older domains hash the verifying contract alone.
 *
 * Used for the Safe transaction under review and for a nested Safe's
 * approveHash transaction.
 */

import type { ReactNode } from 'react';
import { domainIncludesChainId, toChecksumAddress, type SafeTxHashResult } from '@shield3/sky-safe-core';
import { HashHex } from './HashHex';

const NETWORK_LABELS: Record<string, string> = {
  ethereum: 'Ethereum Mainnet',
  base: 'Base',
  sepolia: 'Sepolia Testnet',
};

/** A labeled value, with an optional tag beside the label and one note below the value. */
function Row({ label, tag, note, children }: { label: string; tag?: ReactNode; note?: string; children: ReactNode }) {
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 mb-1.5">
        <p className="text-sm font-semibold text-gray-700">{label}</p>
        {tag}
      </div>
      {children}
      {note && <p className="text-xs text-gray-500 mt-1">{note}</p>}
    </div>
  );
}

export function DerivationTag({ children, tone = 'gray' }: { children: ReactNode; tone?: 'gray' | 'green' }) {
  return (
    <span className={`text-xs ${tone === 'green' ? 'font-medium text-green-800' : 'text-gray-500'}`}>{children}</span>
  );
}

/** The dark value box, one per value. */
function ValueBox({ children }: { children: ReactNode }) {
  return <div data-value-box className="bg-gray-900 p-3 rounded-lg">{children}</div>;
}

/** Leads from the band above to the value below, on the shared edge. */
function Arrow() {
  return (
    <div aria-hidden="true" className="flex h-7 text-gray-400">
      <svg width="14" height="28" viewBox="0 0 14 28" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M7 0v25M2 20l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
}

export function SafeTxHashDerivation({
  network,
  chainId,
  safeAddress,
  version,
  hashes,
  safeTxHashTag,
  children,
}: {
  network: string;
  chainId: number;
  safeAddress: string;
  version: string;
  hashes: SafeTxHashResult;
  /** Where the signer compares the safeTxHash, or its check result. */
  safeTxHashTag?: ReactNode;
  /** Rendered directly under the safeTxHash, for example a mismatch block. */
  children?: ReactNode;
}) {
  const withChainId = domainIncludesChainId(version);
  const verifyingContract = toChecksumAddress(safeAddress) ?? safeAddress;

  return (
    <div>
      <div className="-mx-3 px-3 sm:-mx-4 sm:px-4 py-3 bg-gray-50 shadow-[inset_2px_0_0_#9ca3af]">
        <p className="text-xs font-medium text-gray-500 mb-2">Compare with your device</p>

        <div className="-mx-1.5 px-1.5 sm:-mx-2 sm:px-2 py-3 bg-white shadow-[inset_2px_0_0_#d1d5db] space-y-3">
          {withChainId && (
            <Row label="Chain ID">
              <ValueBox>
                <span className="font-mono text-sm tracking-wide text-gray-200">
                  {chainId} · {NETWORK_LABELS[network] ?? network}
                </span>
              </ValueBox>
            </Row>
          )}
          <Row label="Verifying contract" note="The Safe address.">
            <ValueBox>
              <HashHex value={verifyingContract} keepCase className="text-sm" />
            </ValueBox>
          </Row>
        </div>

        <Arrow />

        <Row
          label="Domain hash"
          tag={<DerivationTag>On some devices</DerivationTag>}
          note={withChainId ? 'Hash of the chain ID and the verifying contract.' : 'Hash of the verifying contract.'}
        >
          <ValueBox>
            <HashHex value={hashes.domainHash} className="text-sm" />
          </ValueBox>
        </Row>

        <div className="mt-4">
          <Row label="Message hash" note="Hash of the transaction fields.">
            <ValueBox>
              <HashHex value={hashes.messageHash} className="text-sm" />
            </ValueBox>
          </Row>
        </div>
      </div>

      <Arrow />

      <Row label="safeTxHash" tag={safeTxHashTag} note="Hash of the domain hash and the message hash.">
        <ValueBox>
          <HashHex value={hashes.safeTxHash} className="text-sm" />
        </ValueBox>
      </Row>

      {children}
    </div>
  );
}
