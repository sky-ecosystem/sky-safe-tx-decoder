/**
 * The hashes of one Safe transaction, in the order a hardware wallet shows
 * them, laid out to show the EIP-712 derivation:
 *
 *   chain ID + verifying contract  ->  domain hash
 *   domain hash + message hash     ->  safeTxHash
 *
 * Two panels with the same padding hold the values: one for what the device
 * shows, one for the safeTxHash. The padding is equal, so every label and
 * value box shares one left edge and one width, and the copy buttons form one
 * column. The panels have one soft fill and a rounded border, with no second
 * band inside. Every arrow is the same glyph at the same x, centred in the
 * gap between the values it connects.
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

/** The dark value box, one per value. Its grouped colouring is what makes a hash easy to compare. */
function ValueBox({ children }: { children: ReactNode }) {
  return <div data-value-box className="bg-gray-900 p-3 rounded-lg">{children}</div>;
}

/** One panel. Both panels use this padding, so their content shares one edge. */
function Panel({ caption, children }: { caption: ReactNode; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4">
      <div className="text-xs font-medium text-gray-500 mb-3">{caption}</div>
      <div className="space-y-4">{children}</div>
    </div>
  );
}

/**
 * Points from the values above to the value below. Always the same glyph at
 * the same x: `pl-3`/`sm:pl-4` match the panel padding, so inside or between
 * panels it sits 12 px in from the value boxes' left edge.
 */
function Arrow({ between = false }: { between?: boolean }) {
  return (
    <div aria-hidden="true" className={`flex text-slate-400 ${between ? 'pl-[13px] sm:pl-[17px]' : ''}`}>
      <svg className="ml-3" width="12" height="20" viewBox="0 0 12 20" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M6 1v17M1.5 13.5 6 18l4.5-4.5" strokeLinecap="round" strokeLinejoin="round" />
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
  /** Where the signer compares the safeTxHash, or its check result. The caption of the second panel. */
  safeTxHashTag?: ReactNode;
  /** Rendered directly under the safeTxHash, for example a mismatch block. */
  children?: ReactNode;
}) {
  const withChainId = domainIncludesChainId(version);
  const verifyingContract = toChecksumAddress(safeAddress) ?? safeAddress;

  return (
    <div>
      <Panel caption="Compare with your device">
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
        <div className="-my-2">
          <Arrow />
        </div>
        <Row
          label="Domain hash"
          tag={<DerivationTag>On some devices</DerivationTag>}
          note={withChainId ? 'Hash of the chain ID and the verifying contract.' : 'Hash of the verifying contract.'}
        >
          <ValueBox>
            <HashHex value={hashes.domainHash} className="text-sm" />
          </ValueBox>
        </Row>
        <Row label="Message hash" note="Hash of the transaction fields.">
          <ValueBox>
            <HashHex value={hashes.messageHash} className="text-sm" />
          </ValueBox>
        </Row>
      </Panel>

      <div className="py-1">
        <Arrow between />
      </div>

      <Panel caption={safeTxHashTag ?? <DerivationTag>Compare with Safe&apos;s Hashes tab</DerivationTag>}>
        <Row label="safeTxHash" note="Hash of the domain hash and the message hash.">
          <ValueBox>
            <HashHex value={hashes.safeTxHash} className="text-sm" />
          </ValueBox>
        </Row>
        {children}
      </Panel>
    </div>
  );
}
