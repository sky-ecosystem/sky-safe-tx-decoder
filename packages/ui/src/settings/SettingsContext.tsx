/**
 * App settings.
 *
 * Like the address book, settings are held in memory only, so a setting resets
 * to its default on every load, and the default is the safe one. The one
 * exception is the Safe API key, kept in localStorage on this device so a
 * signer does not paste it on every visit. It is sent only to
 * https://api.safe.global, as a bearer token, and is never logged, put in a
 * URL or exported.
 *
 * Two settings. The remote address book URL here is the manual override only:
 * the deployment's own URL is read at run time from /sky-safe-config.json (see
 * AddressBookContext), so the hosted bundle carries no configuration.
 *
 * The Sourcify ABI fallback: when the Safe Transaction
 * Service cannot decode a call, and this is enabled, the app fetches the
 * contract's verified ABI from Sourcify and decodes with it. It is ON by
 * default: the Safe API decoding gap is common enough that a signer is better
 * served seeing a verified decoding than raw bytes. The request it makes to
 * sourcify.dev reveals which contract — and therefore which transaction — is
 * being inspected; a signer who does not want that egress can turn it off. The
 * decoding it produces is always re-encoded and byte-compared against the raw
 * calldata before display, exactly like Safe API decodings.
 */

import { createContext, useContext, useState, type ReactNode } from 'react';
import { setSafeApiKey as setCoreSafeApiKey } from '@shield3/sky-safe-core';

/** localStorage key for the Safe API key. This device only. */
const SAFE_API_KEY_STORAGE = 'sky-safe:safe-api-key';

function readStoredSafeApiKey(): string {
  try {
    return window.localStorage.getItem(SAFE_API_KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
}

function writeStoredSafeApiKey(key: string): void {
  try {
    if (key) window.localStorage.setItem(SAFE_API_KEY_STORAGE, key);
    else window.localStorage.removeItem(SAFE_API_KEY_STORAGE);
  } catch {
    // Storage blocked or unavailable. The key still applies for this session.
  }
}

// Apply a stored key before any request goes out.
// A stored key that the core refuses is removed.
try {
  setCoreSafeApiKey(readStoredSafeApiKey());
} catch {
  writeStoredSafeApiKey('');
}

interface SettingsValue {
  /** Fetch a verified ABI from Sourcify when the Safe API cannot decode a call. */
  sourcifyFallback: boolean;
  setSourcifyFallback: (enabled: boolean) => void;
  /**
   * Manual override for the remote address book URL. Empty by default and on
   * the hosted copy; the effective URL is this when set, else the one the
   * deployment configured.
   */
  remoteAddressBookUrl: string;
  setRemoteAddressBookUrl: (url: string) => void;
  /** Whether a Safe API key is stored. The key itself stays out of React state. */
  hasSafeApiKey: boolean;
  /**
   * Store a Safe API key on this device, or clear it with an empty string.
   * Throws when the key holds a character outside visible ASCII.
   */
  setSafeApiKey: (key: string) => void;
}

const SettingsContext = createContext<SettingsValue | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [sourcifyFallback, setSourcifyFallback] = useState(true);
  // Always empty at startup. A signer running a local copy can type a URL for
  // the session; nothing is written anywhere and nothing survives the tab.
  const [remoteAddressBookUrl, setRemoteAddressBookUrl] = useState('');
  const [hasSafeApiKey, setHasSafeApiKey] = useState(() => readStoredSafeApiKey() !== '');
  // Throws, without storing anything, when the core refuses the key.
  const setSafeApiKey = (key: string) => {
    const trimmed = key.trim();
    setCoreSafeApiKey(trimmed);
    writeStoredSafeApiKey(trimmed);
    setHasSafeApiKey(trimmed !== '');
  };

  return (
    <SettingsContext.Provider
      value={{
        sourcifyFallback,
        setSourcifyFallback,
        remoteAddressBookUrl,
        setRemoteAddressBookUrl,
        hasSafeApiKey,
        setSafeApiKey,
      }}
    >
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings(): SettingsValue {
  const ctx = useContext(SettingsContext);
  if (!ctx) {
    throw new Error('useSettings must be used within a SettingsProvider');
  }
  return ctx;
}
