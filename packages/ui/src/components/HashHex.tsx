/**
 * Renders a hash / hex string for character-by-character verification against a
 * hardware-wallet screen, applying common practices for reading long hex:
 *
 *   - fixed 4-character blocks, alternating white / blue by POSITION (not value)
 *     so the eye can track which block it's on (color-only chunking — no spaces
 *     between blocks, by preference)
 *   - a gap splitting the value into two equal halves
 *   - monospace + letter-spacing for legibility
 *   - optional uppercase to mirror what devices like Ledger display
 *
 * The full value is always rendered in order — never grouped away or truncated.
 */

import { createContext, useContext, useState, type ReactNode } from 'react';

/**
 * The page's hash case, shared by every hash on it, so a signer compares one
 * format everywhere. The ABC/abc toggle in the hash section sets it.
 */
const HashCaseContext = createContext<{ uppercase: boolean; setUppercase: (value: boolean) => void }>({
  uppercase: true,
  setUppercase: () => {},
});

export function HashCaseProvider({ children }: { children: ReactNode }) {
  const [uppercase, setUppercase] = useState(true);
  return <HashCaseContext.Provider value={{ uppercase, setUppercase }}>{children}</HashCaseContext.Provider>;
}

export function useHashCase() {
  return useContext(HashCaseContext);
}

/** The ABC/abc toggle for the page's hash case. */
export function HashCaseToggle() {
  const { uppercase, setUppercase } = useHashCase();
  return (
    <div className="inline-flex overflow-hidden rounded border border-gray-200 text-xs">
      <button
        type="button"
        onClick={() => setUppercase(true)}
        className={`px-2 py-0.5 ${uppercase ? 'bg-gray-100 text-gray-800' : 'text-gray-400 hover:text-gray-600'}`}
      >
        ABC
      </button>
      <button
        type="button"
        onClick={() => setUppercase(false)}
        className={`px-2 py-0.5 ${!uppercase ? 'bg-gray-100 text-gray-800' : 'text-gray-400 hover:text-gray-600'}`}
      >
        abc
      </button>
    </div>
  );
}

/** Copies the exact full value. */
function CopyHashButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          setCopied(false);
        }
      }}
      className="ml-auto shrink-0 px-2 py-0.5 text-xs font-sans tracking-normal rounded border border-gray-500 text-gray-200 hover:bg-gray-700"
      aria-label={label}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

interface HashHexProps {
  value: string;
  /** Uppercase the hex body (the 0x prefix stays lowercase), matching Ledger. Defaults to the page's case. */
  uppercase?: boolean;
  /**
   * Render the value in its own case and ignore the page's case. For an
   * EIP-55 checksummed address, whose mixed case is part of the value.
   */
  keepCase?: boolean;
  className?: string;
}

/**
 * A hash on its own labeled line, in the shared format, with a copy button.
 * The one way this app shows a hash.
 */
export function HashField({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  return (
    <div>
      <p className="text-sm font-semibold text-gray-700 mb-2">{label}</p>
      <div className="bg-gray-900 p-3 rounded-lg">
        <HashHex value={value} className="text-sm" />
      </div>
      {note && <p className="text-xs text-gray-500 mt-1">{note}</p>}
    </div>
  );
}

const GROUP = 4;

export function HashHex({ value, uppercase: uppercaseProp, keepCase = false, className = '' }: HashHexProps) {
  const page = useHashCase();
  const uppercase = uppercaseProp ?? page.uppercase;
  const hasPrefix = /^0x/i.test(value);
  const rawBody = hasPrefix ? value.slice(2) : value;
  const body = keepCase ? rawBody : uppercase ? rawBody.toUpperCase() : rawBody.toLowerCase();

  const groups: string[] = [];
  for (let i = 0; i < body.length; i += GROUP) {
    groups.push(body.slice(i, i + GROUP));
  }
  const splitAt = Math.ceil(groups.length / 2);

  // Color by global group index so parity carries across the half gap. Each
  // group is an inline block, so a narrow screen wraps between groups and
  // never inside one.
  const renderGroups = (from: number, to: number) =>
    groups.slice(from, to).map((group, idx) => {
      const gi = from + idx;
      return (
        <span key={gi} className={`inline-block ${gi % 2 === 1 ? 'text-sky-400' : 'text-gray-200'}`}>
          {group}
        </span>
      );
    });

  // Below the sm breakpoint each half shows as two lines of equal length, so
  // a 32-byte hash reads as four even rows of four groups. From sm up, each
  // half is one line.
  const renderHalf = (from: number, to: number, prefix: boolean) => {
    const mid = from + Math.ceil((to - from) / 2);
    return (
      <>
        <span className="block sm:inline">
          {prefix && <span className="inline-block text-gray-200">0x</span>}
          {renderGroups(from, mid)}
        </span>
        <span className="block sm:inline">{renderGroups(mid, to)}</span>
      </>
    );
  };

  // The copy button is pinned to the right edge of the box, so the buttons of
  // stacked boxes form one column. At phone width the value takes the whole
  // row and the button moves to its own row, still at the right edge.
  return (
    <span className={`flex flex-wrap items-start sm:items-center gap-x-4 gap-y-2 font-mono tracking-wide ${className}`}>
      <span className="flex flex-wrap items-baseline gap-x-5 gap-y-1 w-full sm:w-auto sm:flex-1 sm:min-w-0">
        <span className="break-all w-full sm:w-auto">{renderHalf(0, splitAt, hasPrefix)}</span>
        <span className="break-all w-full sm:w-auto">{renderHalf(splitAt, groups.length, false)}</span>
      </span>
      <CopyHashButton value={value} label={keepCase ? 'Copy address' : 'Copy hash'} />
    </span>
  );
}
