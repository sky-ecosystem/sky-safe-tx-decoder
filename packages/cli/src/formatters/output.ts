/**
 * Output formatting utilities for CLI
 * Port of bash script lines 404-563 (formatting functions)
 */

import chalk from 'chalk';
import type {
  SafeApiMultisigTransaction,
  DecodedTransactionData,
  DecodedFunction,
  SecurityAnalysisResult,
  SafeApiDataDecoded,
  DecodeVerificationStatus,
  NestedSafeHashResult,
  EmbeddedSafeTransactionReview,
} from '@shield3/sky-safe-core';
import {
  domainIncludesChainId,
  findForwardedCalls,
  getAddressTag,
  hasOwnFinding,
  isApiFallbackSentinel,
  isPauFrozenTableCaveat,
} from '@shield3/sky-safe-core';
import type { Address } from 'viem';
import { getAddress } from 'viem';

/**
 * Badge for a verification outcome.
 *
 * "We re-encoded the decoded parameters and got different bytes" and "we could
 * not run that check" are different claims, so they get different badges.
 */
function verificationBadge(verification: { verified: boolean; status?: DecodeVerificationStatus }): string {
  if (verification.verified) return chalk.green('✓ Verified');
  if (verification.status === 'unverifiable') return chalk.dim('- Not verified');
  return chalk.red('⚠ Mismatch');
}

/**
 * Print the calls a one-layer decoding forwards and does not decode.
 *
 * A Safe API decoding of a forwarder such as `call(address target, bytes data)`
 * is correct for the outer call and says nothing about `data`, which is what
 * executes. This prints the same "Not decoded" state an undecodable call gets,
 * with the target, selector and complete calldata. See forwarded-calls.ts.
 */
function printForwardedCalls(parameters: SafeApiDataDecoded['parameters'], indent: string): void {
  for (const call of findForwardedCalls(parameters)) {
    console.log(
      chalk.yellow(
        `\n${indent}⚠️  Not decoded: the call forwarded in the argument ${call.path}. This decoding covers the outer call only. ` +
          `Verify the forwarded calldata independently before signing.`
      )
    );
    console.log(`${indent}Forwarded to: ${chalk.cyan(call.target ?? 'not determined from the decoding')}`);
    console.log(`${indent}Function selector: ${chalk.cyan(call.selector)}`);
    console.log(`${indent}Calldata: ${chalk.dim(call.calldata)}`);
  }
}

/**
 * Print a section header
 */
export function printHeader(text: string): void {
  console.log(`\n${chalk.underline(text)}`);
}

/**
 * Print a labeled field
 */
export function printField(label: string, value: string | number): void {
  console.log(`${label}: ${chalk.green(value)}`);
}

/**
 * Print transaction data from Safe API
 */
export function printTransactionData(
  tx: SafeApiMultisigTransaction,
  options: {
    /** The Safe's threshold, when the record does not carry confirmationsRequired. */
    threshold?: number | null;
  } = {}
): void {
  printHeader('Transaction Data');
  printField('Safe address', tx.safe);

  // Print 'To' field with address tag if available
  const tag = getAddressTag(tx.to as Address);
  if (tag) {
    console.log(`To: ${chalk.green(tx.to)} ${chalk.blue(`[${tag.label}]`)}`);
    console.log(`    ${chalk.dim(tag.description)}`);
  } else {
    printField('To', tx.to);
  }

  printField('Value', `${tx.value} wei`);
  printField('Data', tx.data || '0x');

  // Operation type
  const operationType = tx.operation === 0 ? 'Call' : tx.operation === 1 ? 'DelegateCall' : 'Unknown';
  printField('Operation', operationType);

  printField('Safe Transaction Gas', tx.safeTxGas);
  printField('Base Gas', tx.baseGas);
  printField('Gas Price', tx.gasPrice);
  printField('Gas Token', tx.gasToken);
  printField('Refund Receiver', tx.refundReceiver);
  printField('Nonce', tx.nonce);

  // Status
  printField('Executed', tx.isExecuted ? 'Yes' : 'No');
  if (tx.isExecuted && tx.isSuccessful !== null) {
    printField('Successful', tx.isSuccessful ? 'Yes' : 'No');
  }

  // Confirmations. The threshold is the Safe's current one, which can differ
  // from the threshold at execution, so an executed transaction shows its
  // count alone. A file may omit confirmationsRequired. It falls back to the
  // file's threshold, and prints the count alone when neither is known.
  const required = typeof tx.confirmationsRequired === 'number' ? tx.confirmationsRequired : options.threshold;
  const confirmed = Array.isArray(tx.confirmations) ? tx.confirmations.length : 0;
  printField(
    'Confirmations',
    !tx.isExecuted && typeof required === 'number' ? `${confirmed}/${required}` : String(confirmed)
  );
}

/**
 * Print decoded transaction data (if available)
 * @param tx - Transaction data
 * @param verification - Optional verification result to display
 */
export function printDecodedData(
  tx: SafeApiMultisigTransaction,
  verification?: { verified: boolean; status?: DecodeVerificationStatus; error?: string; trailingData?: string } | null,
  options: {
    /** A custom decoder decoded this call, including anything it forwards. */
    customDecoded?: boolean;
    /** The section below that decodes this call with a built-in decoder, if any. */
    builtInBelow?: string;
    /** Where the transaction came from: a -f file or the Safe Transaction Service. */
    source?: 'file' | 'api';
  } = {}
): void {
  // The Safe "fallback" sentinel means the service could not decode the call —
  // handle it like no decoded data (show the selector / raw), not a real method.
  if (!tx.dataDecoded || isApiFallbackSentinel(tx.dataDecoded)) {
    // Check for special cases
    if (!tx.data || tx.data === '0x') {
      const method =
        tx.to === tx.safe && tx.value === '0'
          ? '0x (On-Chain Rejection)'
          : tx.to === tx.safe && tx.value !== '0'
            ? '0x (ETH Self-Transfer)'
            : tx.to !== tx.safe && tx.value === '0'
              ? '0x (Zero-Value ETH Transfer)'
              : '0x (ETH Transfer)';

      printHeader('Decoded Data');
      printField('Method', method);
      printField('Parameters', '[]');
    } else if (tx.dataDecodedUnavailable !== undefined) {
      // A Safe Queue Service record does not carry a decoding, and the Safe
      // Decoder Service did not give one. That is not the same as "no ABI".
      printHeader('Decoded Data');
      printField('Method', 'Not decoded');
      printField('Function selector', tx.data.slice(0, 10));
      console.log(
        chalk.yellow(
          `  The Safe Decoder Service did not answer (${tx.dataDecodedUnavailable}).\n` +
            '  Verify the raw calldata above independently before signing.'
        )
      );
    } else {
      // No Safe API decoding. When a built-in decoder decodes the call below,
      // point there. Otherwise say plainly that nothing decodes it and show
      // the selector. This tool does not guess a signature from four bytes.
      const missing =
        options.source === 'file'
          ? 'The file does not carry a Safe API decoding.'
          : 'The Safe Decoder Service has no ABI for this contract.';
      printHeader('Decoded Data');
      if (options.builtInBelow) {
        printField('Method', `decoded by this tool's built-in decoder (see ${options.builtInBelow} below)`);
        printField('Function selector', tx.data.slice(0, 10));
        console.log(chalk.dim(`  ${missing}`));
      } else {
        printField('Method', 'Not decoded');
        printField('Function selector', tx.data.slice(0, 10));
        console.log(
          chalk.dim(
            `  ${missing} No built-in decoder covers this call.\n` +
              '  Verify the raw calldata above independently before signing.'
          )
        );
      }
    }
    return;
  }

  printHeader('Decoded Data');

  // Print method with verification status
  if (verification) {
    console.log(`Method: ${chalk.green(tx.dataDecoded.method)} ${verificationBadge(verification)}`);
  } else {
    printField('Method', tx.dataDecoded.method);
  }

  // A failed re-encode comparison is a stop signal. Being unable to run the
  // comparison at all is not — keep them visually distinct.
  if (verification?.status === 'unverifiable') {
    console.log(chalk.dim(`  Could not run the re-encode check: ${verification.error}`));
    console.log(chalk.dim('  This is not evidence of a mismatch.'));
  } else if (verification?.status === 'trailing-data' && verification.error) {
    // The warning states the byte count. The bytes go on their own labeled line.
    console.log(chalk.yellow(`  ${verification.error}`));
    if (verification.trailingData) console.log(`  ${chalk.dim('Extra calldata:')} ${chalk.cyan(verification.trailingData)}`);
  } else if (!verification?.verified && verification?.error) {
    console.log(chalk.red(`  ⚠️  Warning: ${verification.error}`));
  }

  if (tx.dataDecoded.parameters.length > 0) {
    console.log('Parameters:');
    for (const param of tx.dataDecoded.parameters) {
      console.log(`  ${chalk.dim(param.name)} (${chalk.dim(param.type)}): ${chalk.cyan(param.value)}`);
    }
    if (!options.customDecoded) printForwardedCalls(tx.dataDecoded.parameters, '  ');
  } else {
    printField('Parameters', '[]');
  }
}

/**
 * Print nested transaction data with Safe API decoding and verification
 */
export function printNestedTransactionData(
  index: number,
  total: number,
  to: string,
  value: string,
  operation: number,
  data: string,
  apiDecoded?: SafeApiDataDecoded | null,
  customDecoded?: DecodedTransactionData | null,
  verification?: { verified: boolean; status?: DecodeVerificationStatus; error?: string; trailingData?: string } | null
): void {
  console.log(chalk.bold.cyan(`\n[Transaction ${index + 1}/${total}]`));
  console.log(chalk.dim('─'.repeat(50)));

  // Print nested transaction details
  let shown = to;
  try {
    shown = getAddress(to);
  } catch {
    shown = to;
  }
  console.log(`${chalk.dim('To')}: ${chalk.green(shown)}`);
  const tag = getAddressTag(to as Address);
  if (tag) {
    console.log(`    ${chalk.blue(`[${tag.label}]`)} ${chalk.dim(tag.description)}`);
  }

  // Under a plain-words card, a value of 0 and a plain call carry nothing to
  // act on. --details prints both.
  const plain = customDecoded?.main.title !== undefined;
  if (!plain || value !== '0' || showDetails) console.log(`${chalk.dim('Value')}: ${chalk.green(value)} wei`);
  if (!plain || operation !== 0 || showDetails) {
    console.log(
      `${chalk.dim('Operation')}: ${chalk.green(operation === 0 ? 'Call' : operation === 1 ? 'DelegateCall' : 'Unknown')}`
    );
  }

  // Print custom decoded data if available
  if (customDecoded && plain) {
    printTreeNode({ ...customDecoded.main, children: customDecoded.nested, location: customDecoded.main.location ?? `Call ${index + 1}` }, 0);
  } else if (customDecoded) {
    printCustomDecodedData(customDecoded);
  }
  // Otherwise print Safe API decoded data with verification
  else if (apiDecoded) {
    console.log(chalk.dim('\nSafe API Decoded Data:'));

    // Print method with verification status
    if (verification) {
      console.log(`  Method: ${chalk.green(apiDecoded.method)} ${verificationBadge(verification)}`);
    } else {
      console.log(`  Method: ${chalk.green(apiDecoded.method)}`);
    }

    // Distinguish a proven mismatch from a check that could not run
    if (verification?.status === 'unverifiable') {
      console.log(chalk.dim(`    Could not run the re-encode check: ${verification.error}`));
    } else if (verification?.status === 'trailing-data' && verification.error) {
      // The warning states the byte count. The bytes go on their own labeled line.
      console.log(chalk.yellow(`    ${verification.error}`));
      if (verification.trailingData) console.log(`    ${chalk.dim('Extra calldata:')} ${chalk.cyan(verification.trailingData)}`);
    } else if (!verification?.verified && verification?.error) {
      console.log(chalk.red(`    ⚠️  Warning: ${verification.error}`));
    }

    // Print parameters
    if (apiDecoded.parameters.length > 0) {
      console.log('  Parameters:');
      for (const param of apiDecoded.parameters) {
        console.log(`    ${chalk.dim(param.name)} (${chalk.dim(param.type)}): ${chalk.cyan(param.value)}`);
      }
      printForwardedCalls(apiDecoded.parameters, '  ');
    } else {
      console.log('  Parameters: []');
    }
  }
  // Neither a custom decoder nor the Safe API could decode this nested call.
  // Show the function selector and the FULL calldata — never a truncated
  // prefix. This is a signing tool: hiding bytes past a cutoff would conceal
  // the very arguments (recipient, amount) the signer must verify.
  else if (data && data !== '0x') {
    console.log(chalk.yellow('\n  Not decoded: no ABI found. Verify the raw calldata before signing.'));
    console.log(`  Function selector: ${chalk.cyan(data.slice(0, 10))}`);
    console.log(`  Calldata: ${chalk.dim(data)}`);
  }
}

/**
 * Print custom decoded data with explanations
 */
export function printCustomDecodedData(decoded: DecodedTransactionData): void {
  printHeader('Custom Decoder Analysis');

  // A call-tree decoding: the call and every call it makes, in plain words.
  if (decoded.main.title) {
    printTreeNode({ ...decoded.main, children: decoded.nested }, 0);
    return;
  }

  // A rating prints only on a call with a finding: a warning or a failed
  // check. The batch also counts a finding in a nested call, or a failed check
  // of the decoder.
  const nestedFinding = (decoded.nested ?? []).some(hasOwnFinding);
  const generalFinding = (decoded.generalWarnings ?? []).length > 0;

  if (decoded.isMulticall) {
    // Print multicall header
    printDecodedFunction(decoded.main, 0, nestedFinding || generalFinding);

    // Print nested calls. A call tree (calls with a path label) prints every
    // level, each call under the call that makes it.
    if (decoded.nested && decoded.nested.length > 0) {
      console.log(chalk.dim('\nNested calls:'));
      for (let i = 0; i < decoded.nested.length; i++) {
        const call = decoded.nested[i]!;
        if (call.title !== undefined) printTreeNode(call, 1);
        else printDecodedFunction(call, i + 1);
      }
    }
  } else {
    // Single function call
    printDecodedFunction(decoded.main, 0, generalFinding);
  }

  // Print general warnings
  if (decoded.generalWarnings && decoded.generalWarnings.length > 0) {
    console.log(chalk.yellow('\n⚠️  General Warnings:'));
    for (const warning of decoded.generalWarnings) {
      console.log(chalk.yellow(`  • ${warning}`));
    }
  }
}

/**
 * Print a single decoded function
 */
function printDecodedFunction(func: DecodedFunction, index: number, findingInside = false): void {
  const prefix = index > 0 ? `  [${index}] ` : '';

  console.log(`\n${prefix}${chalk.bold(func.name)}${chalk.dim(` (${func.signature})`)}`);
  // Every line of the explanation carries the prefix, so a multi-line
  // explanation stays with its call.
  for (const line of func.explanation.split('\n')) console.log(`${prefix}${chalk.italic(line)}`);

  // Labeled rows, such as the extra calldata bytes, in full. The detail rows
  // print with --details.
  for (const row of func.rows ?? []) {
    console.log(`${prefix}${chalk.dim(`${row.label}:`)} ${chalk.cyan(row.value)}${addressLabel(row.value)}`);
  }
  if (showDetails) {
    for (const row of func.detailRows ?? []) {
      console.log(`${prefix}${chalk.dim(`${row.label}:`)} ${row.value}${addressLabel(row.value)}`);
    }
  }

  // Print parameters
  if (func.parameters.length > 0) {
    console.log(`${prefix}${chalk.dim('Parameters:')}`);
    for (const param of func.parameters) {
      console.log(`${prefix}  ${chalk.dim(param.name)} (${chalk.dim(param.type)}): ${chalk.cyan(String(param.value))}`);
    }
  }

  // Print the raw calldata of a nested call, where the decoder carried it.
  // A batch decoder puts each call's target and calldata on the call itself,
  // so the raw bytes stay next to the decoding of those same bytes. Printed in
  // full: a hex string is the one thing this tool must never shorten.
  if (func.target) {
    console.log(`${prefix}${chalk.dim('Target:')} ${chalk.cyan(func.target)}`);
  }
  if (func.rawCalldata) {
    console.log(`${prefix}${chalk.dim('Raw calldata:')} ${chalk.gray(func.rawCalldata)}`);
  }

  // Print function-specific warnings
  if (func.warnings && func.warnings.length > 0) {
    for (const warning of func.warnings) {
      // The PAU frozen-table note is not a finding. It prints as a plain note.
      if (isPauFrozenTableCaveat(warning)) {
        console.log(`${prefix}${chalk.dim(warning)}`);
        continue;
      }
      // Decoders often start a warning with the emoji already. Do not print it twice.
      const marked = warning.startsWith('⚠️') ? warning : `⚠️  ${warning}`;
      console.log(`${prefix}${chalk.yellow(marked)}`);
    }
  }

  // Print the risk level only with a finding, as the call-tree view does. A
  // risk level alone is not a finding.
  const rated = (func.riskLevel === 'high' || func.riskLevel === 'medium') && (hasOwnFinding(func) || findingInside);
  if (rated && func.riskLevel) {
    const riskColor = func.riskLevel === 'high' ? chalk.red : func.riskLevel === 'medium' ? chalk.yellow : chalk.blue;
    console.log(`${prefix}${riskColor(`Risk: ${func.riskLevel}`)}`);
  }
}

/** Print raw parameters and raw calldata. Off by default. */
let showDetails = false;

export function setDetails(on: boolean): void {
  showDetails = on;
}

/** The Safe under review, so its address prints as "[Your Safe]". */
let reviewSafe: string | undefined;

export function setReviewSafe(address: string | undefined): void {
  reviewSafe = address;
}

/** The label this tool knows for an address value, or a note that it has none. */
function addressLabel(value: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) return '';
  if (reviewSafe && value.toLowerCase() === reviewSafe.toLowerCase()) return ` ${chalk.blue('[Your Safe]')}`;
  const tag = getAddressTag(value as Address);
  return tag ? ` ${chalk.blue(`[${tag.label}]`)}` : chalk.dim(' (no label in the address book)');
}

/** A hash on its own labeled line, in full. */
function printHashLine(label: string, value: string, pad = ''): void {
  console.log(`${pad}${chalk.dim(`${label}:`)}`);
  console.log(`${pad}  ${chalk.green(value)}`);
}

/**
 * Print one call of a decoded call tree, then its children, indented by depth.
 *
 * By default: the card's short label, what the call does, its labeled rows,
 * its hashes on their own lines and its warnings. With --details: also the
 * signature, the detail rows, the envelope fields, the raw parameters and the
 * raw calldata, all in full.
 */
function printTreeNode(func: DecodedFunction, depth: number): void {
  const pad = '  '.repeat(depth);
  console.log(`\n${pad}${chalk.bold.magenta(func.location ?? 'Safe transaction')}`);
  console.log(`${pad}  ${chalk.bold(func.title ?? func.name)}`);
  if (func.target) console.log(`${pad}  ${chalk.dim('Contract:')} ${chalk.cyan(func.target)}${addressLabel(func.target)}`);
  for (const row of func.rows ?? []) console.log(`${pad}  ${chalk.dim(`${row.label}:`)} ${chalk.cyan(row.value)}${addressLabel(row.value)}`);
  for (const hash of func.hashes ?? []) printHashLine(hash.label, hash.value, `${pad}  `);
  // A call without a plain title shows its explanation and parameters, as a
  // decoder result without a call tree does.
  if (func.title === undefined) {
    for (const line of func.explanation.split('\n')) console.log(`${pad}  ${chalk.italic(line)}`);
    for (const param of func.parameters) {
      console.log(`${pad}  ${chalk.dim(param.name)} (${chalk.dim(param.type)}): ${String(param.value)}${addressLabel(String(param.value))}`);
    }
  }
  for (const warning of func.warnings ?? []) {
    // The PAU frozen-table note is not a finding. It prints as a plain note.
    if (isPauFrozenTableCaveat(warning)) {
      console.log(`${pad}  ${chalk.dim(warning)}`);
      continue;
    }
    const marked = warning.startsWith('⚠️') ? warning : `⚠️  ${warning}`;
    console.log(`${pad}  ${func.riskLevel === 'high' ? chalk.red(marked) : chalk.yellow(marked)}`);
  }
  // A call that is not decoded shows its raw calldata by default: its warning
  // asks the signer to verify that calldata.
  const notDecoded = func.name === 'not decoded';
  if (notDecoded && func.rawCalldata) console.log(`${pad}  ${chalk.dim('Raw calldata:')} ${chalk.gray(func.rawCalldata)}`);
  if (showDetails) {
    console.log(`${pad}  ${chalk.dim('Details')}`);
    console.log(`${pad}    ${chalk.dim('Function:')} ${func.signature}`);
    for (const row of func.detailRows ?? []) {
      console.log(`${pad}    ${chalk.dim(`${row.label}:`)} ${row.value}${addressLabel(row.value)}`);
    }
    for (const field of func.callFields ?? []) {
      console.log(`${pad}    ${chalk.dim(`${field.name} (${field.type}):`)} ${String(field.value)}`);
    }
    // A plain-words card states the explanation in its title and rows. A
    // call without a title printed its parameters above.
    if (func.title !== undefined) {
      for (const param of func.parameters) {
        console.log(`${pad}    ${chalk.dim(param.name)} (${chalk.dim(param.type)}): ${String(param.value)}`);
      }
    }
    if (func.rawCalldata && !notDecoded) console.log(`${pad}    ${chalk.dim('Raw calldata:')} ${chalk.gray(func.rawCalldata)}`);
  }
  for (const child of func.children ?? []) printTreeNode(child, depth + 1);
}

/**
 * Print what a signer checks first: each embedded Safe transaction's nonce and
 * safeTxHash, with what to compare the hash with.
 */
export function printReviewSummary(input: { embedded: EmbeddedSafeTransactionReview[] }): void {
  if (input.embedded.length === 0) return;
  console.log(chalk.bold('\n========================================'));
  console.log(chalk.bold('= Review Summary                       ='));
  console.log(chalk.bold('========================================'));

  for (const embedded of input.embedded) {
    console.log(chalk.bold('\nEmbedded Safe transaction'));
    console.log('  The Safe transaction under review contains an embedded Safe transaction.');
    if (embedded.hashes) {
      printHashLine('safeTxHash of the embedded Safe transaction', embedded.hashes.safeTxHash, '  ');
      console.log(chalk.dim(`  Compare the hash with the recorded safeTxHash of the Safe transaction at nonce ${embedded.nonce}.`));
    } else {
      console.log(chalk.red('  The tool does not support this Safe version for hashing. Compute the hash another way before signing.'));
    }
  }
}

/**
 * Print network configuration
 */
export function printNetworkConfig(network: string, chainId: number): void {
  console.log(chalk.bold('\n==================================='));
  console.log(chalk.bold('= Selected Network Configuration ='));
  console.log(chalk.bold('===================================\n'));
  printField('Network', network);
  printField('Chain ID', chainId);
}

/**
 * Print safe transaction hash
 */
export function printSafeTxHash(hash: string): void {
  printHeader('safeTxHash');
  console.log(chalk.green(hash));
}

const NETWORK_LABELS: Record<string, string> = {
  ethereum: 'Ethereum Mainnet',
  base: 'Base',
  sepolia: 'Sepolia Testnet',
};

/**
 * The hashes of one Safe transaction in the order a hardware wallet shows
 * them, with one note each: the Safe version, then under "Compare with your
 * device:" the chain ID (only when the domain includes chainId, 1.3.0 and
 * later), the verifying contract, the domain hash and the message hash, then
 * the safeTxHash. The caller prints the safeTxHash's source on the next line.
 */
function printDeviceHashes({
  network,
  chainId,
  safeAddress,
  version,
  domainHash,
  messageHash,
  safeTxHash,
}: {
  network: string;
  chainId: number;
  safeAddress: string;
  version: string;
  domainHash: string;
  messageHash: string;
  safeTxHash: string;
}): void {
  const withChainId = domainIncludesChainId(version);
  let verifyingContract = safeAddress;
  try {
    verifyingContract = getAddress(safeAddress);
  } catch {
    // Not a 20-byte address: print it exactly as given.
  }
  const note = (text: string) => console.log(chalk.dim(`    ${text}`));

  console.log(`\n${chalk.dim('Safe Version')}: ${chalk.cyan(version)}`);

  printHeader('Compare with your device:');
  if (withChainId) {
    console.log(`  Chain ID: ${chalk.green(chainId)} ${chalk.dim(`(${NETWORK_LABELS[network] ?? network})`)}`);
  }
  console.log(`  Verifying contract: ${chalk.green(verifyingContract)}`);
  note('The Safe address.');
  console.log(`  Domain hash (on some devices): ${chalk.green(domainHash)}`);
  note(withChainId ? 'Hash of the chain ID and the verifying contract.' : 'Hash of the verifying contract.');
  console.log(`  Message hash: ${chalk.green(messageHash)}`);
  note('Hash of the transaction fields.');

  console.log(`\nsafeTxHash: ${chalk.green(safeTxHash)}`);
  console.log(chalk.dim('  Hash of the domain hash and the message hash.'));
}

/**
 * Print the hashes in the order a hardware wallet shows them, as the web UI
 * does: the EIP-712 domain contents (chain ID and verifying contract), the
 * domain hash, the message hash, then the safeTxHash.
 *
 * A device shows the first four. Some devices do not show the domain hash. A
 * device does not show the safeTxHash. Its source is the Safe API, the file,
 * or Safe's Hashes tab when neither carries one.
 *
 * The chain ID line is printed only when the Safe version's domain includes
 * chainId (1.3.0 and later).
 *
 * Reference: bash script lines 480-485, 664-673
 */
export function printHashVerification({
  network,
  chainId,
  safeAddress,
  version,
  domainHash,
  messageHash,
  calculatedHash,
  expected,
}: {
  network: string;
  chainId: number;
  safeAddress: string;
  version: string;
  domainHash: string;
  messageHash: string;
  calculatedHash: string;
  /**
   * The safeTxHash to compare with and where it comes from, or null when
   * there is none (a -f file without a safeTxHash).
   */
  expected: { hash: string; source: 'api' | 'file'; isValid: boolean } | null;
}): void {
  printDeviceHashes({ network, chainId, safeAddress, version, domainHash, messageHash, safeTxHash: calculatedHash });
  if (!expected) {
    console.log("  Compare with Safe's Hashes tab.");
  } else {
    const target = expected.source === 'api' ? 'the Safe API' : 'the safeTxHash in the file';
    if (expected.isValid) {
      console.log(chalk.bold.green(`  ✓ HASH VERIFIED: Matches ${target}.`));
    } else {
      // The Safe API case can be a sign of tampering. The file case states
      // only that the file's hash does not match.
      if (expected.source === 'api') {
        console.log(chalk.bold.red('  ✗ The Safe API reports a different safeTxHash for this transaction.'));
        console.log(chalk.red(`  safeTxHash from the Safe API: ${expected.hash}`));
        console.log(chalk.red('  This can be a sign of tampering.'));
      } else {
        console.log(chalk.bold.red('  ✗ The safeTxHash in the file does not match this transaction.'));
        console.log(chalk.red(`  safeTxHash in the file: ${expected.hash}`));
      }
      console.log(chalk.red('  Do not sign this transaction.'));
    }
  }

  console.log(chalk.bold('\nIf any value differs, do not sign.'));
}

/**
 * Print the hashes a nested Safe's own signers verify.
 *
 * A nested Safe (a Safe that is an owner of the Safe under analysis) approves by
 * executing `approveHash(bytes32)` on the parent. Its signers see the hashes of
 * that transaction, not the parent's.
 */
export function printNestedSafeHashes({
  network,
  chainId,
  nestedSafeAddress,
  nestedSafeVersion,
  result,
}: {
  network: string;
  chainId: number;
  nestedSafeAddress: string;
  nestedSafeVersion: string;
  result: NestedSafeHashResult;
}): void {
  console.log(chalk.bold('\n========================================'));
  console.log(chalk.bold('= Nested Safe Hashes                  ='));
  console.log(chalk.bold('========================================'));

  console.log(`\n${chalk.dim('Nested Safe')}: ${chalk.cyan(nestedSafeAddress)}`);
  console.log(`${chalk.dim('Nested Safe Version')}: ${chalk.cyan(nestedSafeVersion)}`);

  printHeader('approveHash Transaction');

  console.log(chalk.dim('To:'));
  console.log(chalk.green(result.transaction.to));

  console.log(chalk.dim('\nValue:'));
  console.log(chalk.green(String(result.transaction.value)));

  console.log(chalk.dim('\nData:'));
  console.log(chalk.green(result.transaction.data));

  console.log(chalk.dim('\nOperation:'));
  console.log(chalk.green(`${result.transaction.operation} (CALL)`));

  console.log(chalk.dim('\nNonce:'));
  console.log(chalk.green(String(result.transaction.nonce)));

  console.log(chalk.dim("\nThe nested Safe's signers verify these hashes."));
  printDeviceHashes({
    network,
    chainId,
    safeAddress: nestedSafeAddress,
    version: nestedSafeVersion,
    domainHash: result.domainHash,
    messageHash: result.messageHash,
    safeTxHash: result.safeTxHash,
  });
  console.log("  Compare with Safe's Hashes tab.");

  console.log(chalk.bold('\nIf any value differs, do not sign.'));
}

/**
 * Print security analysis warnings
 * Reference: bash script lines 789-853 (security checks)
 */
export function printSecurityWarnings(
  analysis: SecurityAnalysisResult,
  options: {
    /** Some call in this transaction is not decoded, decoded as high risk, or failed its re-encode check. */
    undecoded?: boolean;
    /** High-risk problems: decoded calls with a high finding of their own. */
    high?: number;
    /**
     * Medium warnings: decoded calls rated medium. Neutral "not verified"
     * states do not count.
     */
    warnings?: number;
    /** The computed safeTxHash does not match the Safe API's, or the file's. */
    hashMismatch?: 'api' | 'file';
  } = {}
): void {
  // Overall risk header. The checks behind it read the transaction's structure
  // (delegate call, gas token, owners, modules, guards, address book), never
  // its decoded calls, so their all-clear is not printed under a call that
  // nothing decoded.
  if (analysis.overallRisk === 'none') {
    if (!printVerdict(options)) console.log(chalk.green('\n✓ No security risks detected'));
    return;
  }

  console.log(chalk.bold('\n========================================'));
  console.log(chalk.bold('= Security Analysis                   ='));
  console.log(chalk.bold('========================================'));

  // Overall risk level
  const riskColor =
    analysis.overallRisk === 'critical'
      ? chalk.bold.red
      : analysis.overallRisk === 'high'
        ? chalk.red
        : analysis.overallRisk === 'medium'
          ? chalk.yellow
          : chalk.blue;

  console.log(riskColor(`\nOverall Risk Level: ${analysis.overallRisk.toUpperCase()}`));

  // Delegate call warnings
  if (analysis.delegateCall.warning) {
    console.log(chalk.bold.red('\n⚠️  DELEGATE CALL WARNING'));
    console.log(chalk.red(analysis.delegateCall.warning));
    console.log(chalk.dim('  Target: ' + analysis.delegateCall.targetAddress));
  } else if (analysis.delegateCall.isDelegateCall && analysis.delegateCall.isTrusted) {
    console.log(chalk.blue('\nℹ️  This transaction uses a trusted delegate call'));
    console.log(chalk.dim('  Target: ' + analysis.delegateCall.targetAddress));
  }

  // Gas token warnings
  if (analysis.gasToken.warnings.length > 0) {
    console.log(chalk.bold.red('\n⚠️  GAS TOKEN WARNINGS'));
    for (const warning of analysis.gasToken.warnings) {
      console.log(chalk.red('  • ' + warning));
    }
    if (analysis.gasToken.usesCustomGasToken) {
      console.log(chalk.dim('  Gas Token: ' + analysis.gasToken.gasToken));
    }
    if (analysis.gasToken.usesCustomRefundReceiver) {
      console.log(chalk.dim('  Refund Receiver: ' + analysis.gasToken.refundReceiver));
    }
    if (analysis.gasToken.hasNonZeroGasPrice) {
      console.log(chalk.dim('  Gas Price: ' + analysis.gasToken.gasPrice));
    }
  }

  // Owner modification warnings
  if (analysis.ownerModification.warning) {
    console.log(chalk.bold.red('\n⚠️  OWNER/THRESHOLD MODIFICATION WARNING'));
    console.log(chalk.red(analysis.ownerModification.warning));

    console.log(chalk.dim('\n  Detected modifications:'));
    for (const mod of analysis.ownerModification.modifications) {
      const nestedTag = mod.isNested ? ' (nested in MultiSend)' : ' (direct call)';
      console.log(chalk.red(`    • ${mod.functionName}${nestedTag}`));
    }
  }

  // Module/Guard warnings
  if (analysis.moduleGuard.warnings && analysis.moduleGuard.warnings.length > 0) {
    console.log(chalk.bold.red('\n⚠️  MODULE/GUARD SECURITY WARNING'));
    for (const warning of analysis.moduleGuard.warnings) {
      console.log(chalk.red(warning));
    }

    if (analysis.moduleGuard.detections.length > 0) {
      console.log(chalk.dim('\n  Detected operations:'));
      for (const detection of analysis.moduleGuard.detections) {
        const nestedTag = detection.isNested ? ' (nested in MultiSend)' : ' (direct call)';
        const trustTag = detection.isTrusted ? ' [TRUSTED]' : ' [UNTRUSTED]';
        const targetInfo = detection.targetAddress ? ` → ${detection.targetAddress}` : '';
        console.log(chalk.red(`    • ${detection.functionName}${targetInfo}${trustTag}${nestedTag}`));
      }
    }
  }

  // Final warning if requires careful review
  if (analysis.requiresCarefulReview) {
    console.log(chalk.bold.red('\n⚠️  This transaction requires CAREFUL REVIEW before signing!'));
    console.log(chalk.yellow('  Please verify all parameters and ensure you understand the implications.'));
  }
  printVerdict(options);
}

/**
 * The final line for decoded calls. Returns false when there
 * is nothing to report, which is the only case the all-clear may print.
 */
function printVerdict(options: {
  undecoded?: boolean;
  high?: number;
  warnings?: number;
  hashMismatch?: 'api' | 'file';
}): boolean {
  const high = options.high ?? 0;
  const warnings = options.warnings ?? 0;
  // A safeTxHash that does not match comes first: it concerns every byte of
  // the transaction, decoded or not.
  if (options.hashMismatch) {
    const target = options.hashMismatch === 'api' ? 'the Safe API' : 'the file';
    console.log(
      chalk.bold.red(
        `\n✗ High risk: The safeTxHash does not match ${target}. Do not sign this transaction.` +
          (high > 0 ? ` Resolve the ${high} other problem${high === 1 ? '' : 's'} above.` : '') +
          (warnings > 0 ? ` Review the ${warnings} warning${warnings === 1 ? '' : 's'} above.` : '')
      )
    );
    return true;
  }
  if (high > 0) {
    console.log(
      chalk.bold.red(
        `\n✗ High risk: ${high} problem${high === 1 ? '' : 's'} above. Do not sign until each problem is resolved.` +
          (warnings > 0 ? ` Review the ${warnings} other warning${warnings === 1 ? '' : 's'} above.` : '')
      )
    );
    return true;
  }
  if (warnings > 0) {
    console.log(
      chalk.yellow(
        `\n⚠️  ${warnings} warning${warnings === 1 ? '' : 's'} above. Review each warning before signing.` +
          (options.undecoded ? ' The tool does not decode or verify every entry in the Safe transaction.' : '')
      )
    );
    return true;
  }
  if (options.undecoded) {
    console.log(
      chalk.yellow(
        '\n⚠️  The tool does not decode or verify every entry in the Safe transaction. Verify those entries above before signing.'
      )
    );
    return true;
  }
  return false;
}
