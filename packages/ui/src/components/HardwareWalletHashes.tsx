/**
 * Hardware wallet verification: the values a signer compares before signing.
 *
 * One layout for every device. The order follows the device screen and the
 * EIP-712 derivation:
 *
 *   chain ID + verifying contract  ->  domain hash
 *   domain hash + message hash     ->  safeTxHash
 *
 * Each grouping is a panel, and an arrow leads from the panel to the value
 * derived from it. The outer panel holds the values a device shows: the domain
 * contents, then the message hash, and on some devices the domain hash. The
 * safeTxHash sits below it. A device does not show it. Safe's Hashes tab does,
 * and on the queued page the Safe API reports it.
 *
 * The chain ID row appears only when the Safe version's domain includes
 * chainId (1.3.0 and later). Older domains hash the verifying contract alone.
 */

import type { ReactNode } from 'react';
import { domainIncludesChainId, toChecksumAddress, type SafeTxHashResult } from '@shield3/sky-safe-core';
import type { HashCheck } from '../analysis/TransactionReview';
import { HashCaseToggle, HashHex, useHashCase } from './HashHex';
import { NestedSafeHashes } from './NestedSafeHashes';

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

function Tag({ children, tone = 'gray' }: { children: ReactNode; tone?: 'gray' | 'green' }) {
  return (
    <span className={`text-xs ${tone === 'green' ? 'font-medium text-green-800' : 'text-gray-500'}`}>{children}</span>
  );
}

/** A value in the shared dark format. An address keeps its checksum case. */
function Value({ value, keepCase = false }: { value: string; keepCase?: boolean }) {
  return (
    <div className="bg-gray-900 p-3 rounded-lg">
      <HashHex value={value} keepCase={keepCase} className="text-sm" />
    </div>
  );
}

/** Leads from a panel to the value derived from it. */
function Arrow() {
  return (
    <div aria-hidden="true" className="pl-5 py-1.5 text-gray-400">
      <svg width="14" height="22" viewBox="0 0 14 22" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M7 0v20M2 15l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </div>
  );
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
  const { uppercase } = useHashCase();
  // Queued page only: the computed hash against the one the Safe API reported.
  // Proposer mode has nothing to compare with until the transaction exists.
  const hashesMatch = hashCheck.kind === 'queued' && hashes.safeTxHash === hashCheck.apiSafeTxHash;
  const withChainId = domainIncludesChainId(version);
  const verifyingContract = toChecksumAddress(safeAddress) ?? safeAddress;

  return (
    <div className="border-2 border-blue-300 rounded-lg overflow-hidden">
      <div className="bg-blue-50 p-4 border-b-2 border-blue-300 flex items-start justify-between gap-3">
        <div>
          <h3 className="text-lg font-bold text-blue-900 mb-1">Hardware Wallet Verification</h3>
          <p className="text-sm text-blue-800">If any value differs, do not sign.</p>
        </div>
        <HashCaseToggle />
      </div>

      <div className="p-3 sm:p-6 space-y-4">
        <div>
          {/* A full-width band at phone width, so a hash half fits on one line. */}
          <div className="-mx-3 border-y border-gray-200 bg-gray-50 p-3 sm:mx-0 sm:rounded-lg sm:border sm:p-4">
            <p className="text-xs font-medium text-gray-500 mb-2">Compare with your device</p>

            <div className="rounded-lg border border-gray-200 bg-white p-3 sm:p-4 space-y-3">
              {withChainId && (
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                  <p className="text-sm font-semibold text-gray-700">Chain ID</p>
                  <p className="font-mono text-sm text-gray-900">{chainId}</p>
                  <p className="text-xs text-gray-500">{NETWORK_LABELS[network] ?? network}</p>
                </div>
              )}
              <Row label="Verifying contract" note="The Safe address.">
                <Value value={verifyingContract} keepCase />
              </Row>
            </div>

            <Arrow />

            <Row
              label="Domain hash"
              tag={<Tag>On some devices</Tag>}
              note={withChainId ? 'Hash of the chain ID and the verifying contract.' : 'Hash of the verifying contract.'}
            >
              <Value value={hashes.domainHash} />
            </Row>

            <div className="mt-4">
              <Row label="Message hash" note="Hash of the transaction fields.">
                <Value value={hashes.messageHash} />
              </Row>
            </div>
          </div>

          <Arrow />

          <Row
            label="safeTxHash"
            tag={
              hashCheck.kind === 'proposal' ? (
                <Tag>Compare with Safe&apos;s Hashes tab</Tag>
              ) : hashesMatch ? (
                <Tag tone="green">Matches the Safe API</Tag>
              ) : undefined
            }
            note="Hash of the domain hash and the message hash."
          >
            <Value value={hashes.safeTxHash} />
          </Row>

          {hashCheck.kind === 'queued' && !hashesMatch && (
            <div role="alert" className="mt-3 bg-red-50 border-2 border-red-300 rounded-lg p-4">
              <p className="font-semibold text-red-900">The safeTxHash does not match the Safe API.</p>
              <p className="text-sm text-red-900 mt-1">Do not sign this transaction.</p>
            </div>
          )}
        </div>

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
          uppercase={uppercase}
        />
      </div>
    </div>
  );
}
