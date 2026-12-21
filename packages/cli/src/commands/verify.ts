/**
 * Verify command - Fetch and display Safe transaction from API
 *
 * Usage:
 *   sky-safe verify --address 0x... --nonce 123 [--network ethereum]
 */

import { Command } from 'commander';
import chalk from 'chalk';
import ora from 'ora';
import { readFileSync } from 'fs';
import inquirer from 'inquirer';
import {
  createSafeApiClient,
  SafeApiError,
  isNetworkSupported,
  getSupportedNetworks,
  loadNetworkContracts,
  decoderRegistry,
  LockstakeEngineDecoder,
  SPBEAMDecoder,
  StUsdsRateSetterDecoder,
  PASConfiguratorDecoder,
  createPauAgentDecoders,
  calculateSafeTxHash,
  calculateNestedSafeTxHash,
  verifySafeTxHash,
  analyzeSecurity,
  decodeMultiSend,
  isMultiSend,
  verifyDecodedData,
  isApiFallbackSentinel,
  createCallTreeDecoders,
  resolveHopeInBatch,
  decodeBuiltIn,
  treeFindings,
  findEmbeddedSafeTransactions,
  resolveTypedSignatures,
  resolveCowOrders,
} from '@shield3/sky-safe-core';
import { isCallFullyDecoded } from '@shield3/sky-safe-core';
import type {
  DecodedTransactionData,
  DecodeVerificationResult,
  SafeApiDataDecoded,
  SafeApiMultisigTransaction,
} from '@shield3/sky-safe-core';
import type { Address, Hex } from 'viem';
import {
  printNetworkConfig,
  printTransactionData,
  printDecodedData,
  printCustomDecodedData,
  printNestedTransactionData,
  printHashVerification,
  printNestedSafeHashes,
  printSecurityWarnings,
  printReviewSummary,
  setDetails,
  setReviewSafe,
} from '../formatters/output.js';

// Register custom decoders
decoderRegistry.register(new LockstakeEngineDecoder());
decoderRegistry.register(new SPBEAMDecoder());
decoderRegistry.register(new StUsdsRateSetterDecoder());
decoderRegistry.register(new PASConfiguratorDecoder());
// One per PAU AdministeredAgent. The CLI does not call an RPC node, so the PAU
// decoder here always reports its dispatch table as frozen and unverified.
for (const decoder of createPauAgentDecoders()) decoderRegistry.register(decoder);
// Morpho Bundler3, 1inch AggregationRouterV6, the UsdsPsmWrapper, MCD Jug and
// CoW Protocol GPv2Settlement. Bundler3 decodes every level of a bundle. See
// packages/core/src/decoders/MORPHO-1INCH.md and COW.md.
for (const decoder of createCallTreeDecoders()) decoderRegistry.register(decoder);

interface VerifyOptions {
  address?: string;
  nonce?: number;
  network: string;
  file?: string;
  /** Owner Safe that approves with approveHash. Enables the nested hash output. */
  nestedSafeAddress?: string;
  nestedSafeNonce?: number;
  nestedSafeVersion?: string;
  /** Print raw parameters and raw calldata for every decoded call. */
  details?: boolean;
}

export function createVerifyCommand(): Command {
  const command = new Command('verify');

  command
    .description('Fetch and verify a Safe transaction from the Safe Queue Service or local file')
    .option('-a, --address <address>', 'Safe multisig address')
    .option('-n, --nonce <nonce>', 'Transaction nonce', parseNonce)
    .option('--network <network>', 'Network name (e.g., ethereum, sepolia)', 'ethereum')
    .option('-f, --file <file>', 'Read transaction from JSON file instead of API')
    .option(
      '--nested-safe-address <address>',
      'Owner Safe that approves this transaction with approveHash. Adds that Safe’s hashes to the output.'
    )
    .option('--nested-safe-nonce <nonce>', 'Nonce of the nested Safe’s approveHash transaction', parseNonce)
    .option('--nested-safe-version <version>', 'Safe contract version of the nested Safe')
    .option('--details', 'Also print raw parameters and raw calldata for every decoded call')
    .action(async (options: VerifyOptions) => {
      try {
        // Validate the nested-Safe flags up front, before any network call, so a
        // missing flag fails immediately rather than after a full analysis.
        if (options.nestedSafeAddress) {
          if (!options.nestedSafeAddress.match(/^0x[a-fA-F0-9]{40}$/)) {
            console.error(chalk.red(`✗ Invalid nested Safe address: ${options.nestedSafeAddress}`));
            process.exit(1);
          }
          if (options.nestedSafeNonce === undefined) {
            console.error(chalk.red('✗ --nested-safe-address requires --nested-safe-nonce'));
            process.exit(1);
          }
          if (!options.nestedSafeVersion) {
            console.error(chalk.red('✗ --nested-safe-address requires --nested-safe-version'));
            process.exit(1);
          }
        } else if (options.nestedSafeNonce !== undefined || options.nestedSafeVersion) {
          console.error(chalk.red('✗ --nested-safe-nonce and --nested-safe-version require --nested-safe-address'));
          process.exit(1);
        }

        // Validate mode
        if (options.file && (options.address || options.nonce !== undefined)) {
          console.error(chalk.red('✗ Cannot use both --file and --address/--nonce'));
          console.error(chalk.dim('  Use --file for local mode OR --address/--nonce for API mode'));
          process.exit(1);
        }

        if (!options.file && (!options.address || options.nonce === undefined)) {
          console.error(chalk.red('✗ Missing required options'));
          console.error(chalk.dim('  Use either:'));
          console.error(chalk.dim('    --file <file>           (local mode)'));
          console.error(chalk.dim('    --address <address> --nonce <nonce>  (API mode)'));
          process.exit(1);
        }

        // Validate network
        if (!isNetworkSupported(options.network)) {
          console.error(chalk.red(`✗ Unsupported network: ${options.network}`));
          // List them here rather than pointing at a `sky-safe networks`
          // command, which this CLI has never registered.
          console.error(chalk.dim(`  Supported networks: ${getSupportedNetworks().join(', ')}`));
          process.exit(1);
        }

        // Load this network's built-in contract labels. Without this the
        // per-network address tags (SPBEAM, LockstakeEngine, USDS, ...) are
        // never registered and no `To` address is ever labelled in the CLI.
        loadNetworkContracts(options.network);

        // Create API client for network info
        const client = createSafeApiClient(options.network);

        // Show network config
        printNetworkConfig(client.getNetworkName(), client.getChainId());

        let tx: SafeApiMultisigTransaction;
        let version: string;
        // A -f file may carry the threshold, for the confirmations line.
        let fileThreshold: number | null = null;
        setDetails(!!options.details);

        if (options.file) {
          // Local mode: read from file
          const spinner = ora('Reading transaction from file...').start();
          try {
            const fileContent = readFileSync(options.file, 'utf-8');
            const jsonData = JSON.parse(fileContent);

            tx = jsonData.transaction;
            version = jsonData.version || '1.3.0'; // Default to 1.3.0 if not specified
            if (typeof jsonData.threshold === 'number') fileThreshold = jsonData.threshold;

            if (!tx) {
              throw new Error('Invalid JSON: missing "transaction" field');
            }

            spinner.succeed('Transaction loaded from file');
          } catch (error) {
            spinner.fail('Failed to read transaction file');
            if (error instanceof Error) {
              console.error(chalk.red(`  ${error.message}`));
            }
            process.exit(1);
          }
        } else {
          // API mode: fetch from Safe API
          // Validate address format (basic check)
          if (!options.address!.match(/^0x[a-fA-F0-9]{40}$/)) {
            console.error(chalk.red(`✗ Invalid address format: ${options.address}`));
            console.error(chalk.dim('  Address must be a 40-character hex string starting with 0x'));
            process.exit(1);
          }

          const spinner = ora('Fetching transaction(s) from Safe API...').start();

          try {
            // The Safe info gives the threshold and the version.
            const safeInfo = await client.fetchSafeInfo(options.address as Address);

            // Fetch all transactions with this nonce
            const transactions = await client.fetchTransactionsByNonce(
              options.address as Address,
              options.nonce!,
              safeInfo
            );

            spinner.stop();

            // If multiple transactions found, let user select
            if (transactions.length > 1) {
              console.log(chalk.yellow(`\n⚠️  Found ${transactions.length} transactions with nonce ${options.nonce}`));
              console.log(chalk.dim('   This can happen when transactions are replaced or cancelled.\n'));

              const choices = transactions.map((t, idx) => {
                const submissionDate = t.submissionDate ? new Date(t.submissionDate).toLocaleString() : 'Unknown';
                const status = t.isExecuted
                  ? t.isSuccessful
                    ? '✅ Executed'
                    : '❌ Failed'
                  : `⏳ Pending (${t.confirmations?.length || 0}/${t.confirmationsRequired} sigs)`;

                return {
                  // The full safeTxHash, never abbreviated. This prompt is how
                  // an operator tells competing transactions on one nonce
                  // apart, and lookalike hashes differ in the middle — exactly
                  // the part an ellipsis removes.
                  name: `[${idx + 1}] ${status} | Submitted: ${submissionDate}\n      ${t.safeTxHash}`,
                  value: idx,
                  short: `Transaction ${idx + 1}`,
                };
              });

              const answer = await inquirer.prompt([
                {
                  type: 'list',
                  name: 'txIndex',
                  message: 'Select which transaction to analyze:',
                  choices: choices,
                },
              ]);

              tx = transactions[answer.txIndex]!;
              console.log(chalk.green(`\n✓ Selected transaction ${answer.txIndex + 1}\n`));
            } else {
              tx = transactions[0]!;
            }

            // Same fallback as fetchSafeVersion.
            version = safeInfo.version || '0.0.0';
            ora().succeed('Transaction fetched successfully');
          } catch (error) {
            spinner.fail('Failed to fetch transaction');
            throw error;
          }
        }

        // The Safe this transaction belongs to.
        const txSafe = (options.file ? tx.safe : options.address!) as Address;

        // Decode once, with the Safe as the sender, recover any signed orders
        // and verify any CoW order against the CoW API. Everything below reads
        // these decodings.
        let topDecoded: DecodedTransactionData | undefined;
        let entryDecoded: Array<DecodedTransactionData | undefined> = [];
        if (tx.data && tx.data !== '0x') {
          if (isMultiSend(tx.data as Hex)) {
            const entries = decodeMultiSend(tx.data as Hex) ?? [];
            entryDecoded = entries.map((entry) =>
              entry.data && entry.data !== '0x'
                ? decodeBuiltIn(entry.to as Address, entry.data, options.network, { executor: txSafe, safe: txSafe })
                : undefined
            );
            // A hope is high unless a later entry of this batch removes the permission.
            resolveHopeInBatch(entries.map((entry, i) => ({ to: entry.to, node: entryDecoded[i]?.main })));
          } else {
            topDecoded = decodeBuiltIn(tx.to, tx.data as Hex, options.network, { executor: txSafe, safe: txSafe });
          }
        }
        await Promise.all([topDecoded, ...entryDecoded].map((decoded) => resolveCowOrders(decoded, options.network)));
        for (const decoded of [topDecoded, ...entryDecoded]) await resolveTypedSignatures(decoded, options.network);
        const trees = topDecoded
          ? [{ decoded: topDecoded }]
          : entryDecoded.map((decoded, i) => ({ decoded, batch: i + 1 }));

        // What a signer checks first: the embedded transaction's hash.
        const embedded = findEmbeddedSafeTransactions({
          trees,
          chainId: client.getChainId(),
          safeAddress: txSafe,
          version,
          nonce: tx.nonce,
        });
        setReviewSafe(txSafe);
        printReviewSummary({ embedded });

        // Display transaction data
        console.log(chalk.bold('\n========================================'));
        console.log(chalk.bold('= Transaction Data and Decoded Info   ='));
        console.log(chalk.bold('========================================'));

        printTransactionData(tx, { threshold: fileThreshold });

        // Verify decoded data if available. Skip the Safe "fallback" sentinel
        // — it is the service's "could not decode", not a real decoding.
        let apiDecodedVerification = null;
        if (tx.data && tx.data !== '0x' && tx.dataDecoded && !isApiFallbackSentinel(tx.dataDecoded)) {
          apiDecodedVerification = verifyDecodedData(tx.data as Hex, tx.dataDecoded);
        }

        // A custom decoder that decodes this call also decodes what it forwards,
        // so the Safe API decoding's "not decoded" notice would be wrong there.
        const customDecodesTop =
          !!tx.data &&
          tx.data !== '0x' &&
          !isMultiSend(tx.data as Hex) &&
          topDecoded !== undefined;

        // A MultiSend batch is decoded below from its raw bytes, entry by entry.
        const multiSendBelow = !!tx.data && isMultiSend(tx.data as Hex) && decodeMultiSend(tx.data as Hex) !== null;
        printDecodedData(tx, apiDecodedVerification, {
          customDecoded: customDecodesTop,
          builtInBelow: customDecodesTop ? 'Custom Decoder Analysis' : multiSendBelow ? 'MultiSend Batched Transactions' : undefined,
          source: options.file ? 'file' : 'api',
        });

        // Any call this run could not fully decode. The security checks below
        // never read decodings, so without this their all-clear would print
        // under a call nothing decoded.
        let undecoded = false;
        // Decoded calls rated medium or high, anywhere in a tree. Each such
        // rating comes with a warning printed above.
        let treeHigh = 0;
        let treeWarnings = 0;
        const countWarnings = (decoded: DecodedTransactionData | null | undefined) => {
          const findings = treeFindings(decoded);
          treeHigh += findings.high.length;
          treeWarnings += findings.medium.length;
        };
        const notFullyDecoded = (
          data: string | null | undefined,
          custom: DecodedTransactionData | null | undefined,
          api: SafeApiDataDecoded | null | undefined,
          verification: DecodeVerificationResult | null
        ): boolean => {
          const usable = api && !isApiFallbackSentinel(api) ? api : null;
          return !isCallFullyDecoded({
            data,
            custom,
            decoded: !!usable,
            parameters: usable?.parameters,
            verification,
          });
        };

        // Try custom decoder if available OR decode MultiSend
        if (tx.data && tx.data !== '0x') {
          // Check if this is a MultiSend transaction
          if (isMultiSend(tx.data as Hex)) {
            console.log(chalk.bold('\n========================================'));
            console.log(chalk.bold('= MultiSend Batched Transactions      ='));
            console.log(chalk.bold('========================================'));

            // Verify the outer MultiSend transaction itself
            if (tx.dataDecoded) {
              const multiSendVerification = verifyDecodedData(tx.data as Hex, tx.dataDecoded);
              if (multiSendVerification.verified) {
                console.log(chalk.green('\n✓ MultiSend outer transaction verified'));
              } else if (multiSendVerification.status === 'unverifiable') {
                // Could not run the check — not the same as a proven mismatch
                console.log(chalk.dim('\n- MultiSend outer transaction not verified'));
                console.log(chalk.dim(`  Could not run the re-encode check: ${multiSendVerification.error}`));
              } else {
                // The service served a decoding of different bytes. The nested
                // calls below are read from the raw bytes, but a mismatch is a
                // stop signal, so the all-clear must not print under it.
                undecoded = true;
                console.log(chalk.red('\n⚠ MultiSend outer transaction verification failed'));
                if (multiSendVerification.error) {
                  console.log(chalk.red(`  ${multiSendVerification.error}`));
                }
                // Extra bytes: the warning states the count, the bytes go on
                // their own labeled line, in full.
                if (multiSendVerification.trailingData) {
                  console.log(`  ${chalk.dim('Extra calldata:')} ${chalk.cyan(multiSendVerification.trailingData)}`);
                }
              }
            }

            const nestedTxs = decodeMultiSend(tx.data as Hex);
            // Bytes that do not parse as a MultiSend batch are not decoded.
            if (!nestedTxs) undecoded = true;

            // Get Safe API decoded nested transactions from valueDecoded
            let apiNestedTxs = null;
            if (tx.dataDecoded?.parameters) {
              const transactionsParam = tx.dataDecoded.parameters.find((p) => p.name === 'transactions');
              if (transactionsParam?.valueDecoded && Array.isArray(transactionsParam.valueDecoded)) {
                apiNestedTxs = transactionsParam.valueDecoded;
              }
            }

            if (nestedTxs) {
              console.log(chalk.dim(`\nFound ${nestedTxs.length} nested transaction(s)\n`));

              for (let i = 0; i < nestedTxs.length; i++) {
                const nestedTx = nestedTxs[i]!;

                // Try to decode with custom decoder
                let customDecoded = null;
                if (nestedTx.data && nestedTx.data !== '0x') {
                  customDecoded = entryDecoded[i] ?? null;
                }

                // Get Safe API decoded data for this nested transaction. The
                // "fallback" sentinel means the service could not decode it —
                // treat it as no decoding so the raw calldata is shown instead.
                const rawApiDecoded = apiNestedTxs?.[i]?.dataDecoded || null;
                const apiDecoded = isApiFallbackSentinel(rawApiDecoded) ? null : rawApiDecoded;

                // Verify Safe API decoded data
                let verification = null;
                if (apiDecoded && nestedTx.data && nestedTx.data !== '0x') {
                  verification = verifyDecodedData(nestedTx.data, apiDecoded);
                }

                if (notFullyDecoded(nestedTx.data, customDecoded, apiDecoded, verification)) undecoded = true;
                countWarnings(customDecoded);

                // Print using the new formatter
                printNestedTransactionData(
                  i,
                  nestedTxs.length,
                  nestedTx.to,
                  nestedTx.value.toString(),
                  nestedTx.operation,
                  nestedTx.data,
                  apiDecoded,
                  customDecoded,
                  verification
                );
              }
            }
          } else {
            // Try direct custom decoder
            const customDecoded = topDecoded;
            if (notFullyDecoded(tx.data, customDecoded, tx.dataDecoded, apiDecodedVerification)) undecoded = true;
            countWarnings(customDecoded);
            if (customDecoded) {
              printCustomDecodedData(customDecoded);
            } else if (decoderRegistry.hasDecoder(tx.to, options.network)) {
              // Decoder exists but couldn't decode - might be unsupported function
              console.log(
                chalk.yellow('\n⚠️  This contract has a custom decoder, but the function is not yet supported.')
              );
              console.log(chalk.dim('   Please verify the transaction carefully.'));
            }
          }
        }

        // Perform security analysis
        const txData = {
          to: tx.to,
          value: tx.value,
          data: (tx.data || '0x') as Hex,
          operation: tx.operation,
          safeTxGas: String(tx.safeTxGas),
          baseGas: String(tx.baseGas),
          gasPrice: tx.gasPrice,
          gasToken: tx.gasToken,
          refundReceiver: tx.refundReceiver,
          nonce: String(tx.nonce),
        };

        // The verdict prints before the hash section, and it covers the hash
        // too: a safeTxHash that does not match is a high finding, as in the
        // web UI summary. The hash section below computes and prints the same
        // values. A Safe version the calculator does not support leaves the
        // verdict to the decoding, and the hash section reports the error.
        let hashMismatch: 'api' | 'file' | undefined;
        try {
          const verdictSafe = options.file ? tx.safe : options.address!;
          const computed = calculateSafeTxHash(client.getChainId(), verdictSafe as Address, txData, version);
          if (tx.safeTxHash && !verifySafeTxHash(computed.safeTxHash, tx.safeTxHash as Hex)) {
            hashMismatch = options.file ? 'file' : 'api';
          }
        } catch {
          hashMismatch = undefined;
        }

        const securityAnalysis = analyzeSecurity(txData);
        printSecurityWarnings(securityAnalysis, {
          undecoded,
          high: treeHigh,
          warnings: treeWarnings,
          hashMismatch,
        });

        // Calculate Safe transaction hash
        console.log(chalk.bold('\n========================================'));
        console.log(chalk.bold('= Hash Calculation & Verification     ='));
        console.log(chalk.bold('========================================'));

        try {
          const safeAddress = options.file ? tx.safe : options.address!;
          const hashResult = calculateSafeTxHash(client.getChainId(), safeAddress as Address, txData, version);

          // A -f file may not carry a safeTxHash. Then there is nothing to
          // compare with, and the signer compares with Safe's Hashes tab.
          const expectedHash = tx.safeTxHash ? (tx.safeTxHash as Hex) : null;
          const isValid = expectedHash !== null && verifySafeTxHash(hashResult.safeTxHash, expectedHash);

          printHashVerification({
            network: client.getNetworkName(),
            chainId: client.getChainId(),
            safeAddress,
            version,
            domainHash: hashResult.domainHash,
            messageHash: hashResult.messageHash,
            calculatedHash: hashResult.safeTxHash,
            expected: expectedHash
              ? { hash: expectedHash, source: options.file ? 'file' : 'api', isValid }
              : null,
          });

          if (!expectedHash) {
            console.log();
            return;
          }

          if (options.nestedSafeAddress) {
            // The approved hash is the one computed here, never tx.safeTxHash
            // from the API. A nested signer approves a bytes32 and nothing else,
            // so an unverified hash must not be turned into an approval.
            if (!isValid) {
              console.log(
                chalk.red(
                  `\n✗ Nested Safe hashes withheld: the parent safeTxHash does not match ${options.file ? 'the safeTxHash in the file' : 'the Safe API'}.`
                )
              );
            } else {
              const nested = calculateNestedSafeTxHash({
                chainId: client.getChainId(),
                nestedSafeAddress: options.nestedSafeAddress as Address,
                nestedSafeNonce: String(options.nestedSafeNonce),
                nestedSafeVersion: options.nestedSafeVersion!,
                parentSafeAddress: safeAddress as Address,
                parentSafeTxHash: hashResult.safeTxHash,
              });

              printNestedSafeHashes({
                network: client.getNetworkName(),
                chainId: client.getChainId(),
                nestedSafeAddress: options.nestedSafeAddress,
                nestedSafeVersion: options.nestedSafeVersion!,
                result: nested,
              });
            }
          }
        } catch (error) {
          console.log(chalk.red('\n✗ Hash calculation failed'));
          console.log(chalk.dim(`  Error: ${error instanceof Error ? error.message : String(error)}`));
          console.log(chalk.yellow('\n⚠️  Cannot verify transaction hash - proceed with caution!'));
        }

        console.log(); // Empty line at end
      } catch (error) {
        if (error instanceof SafeApiError) {
          console.error(chalk.red(`\n✗ ${error.message}`));
          if (error.statusCode === 404) {
            console.error(
              chalk.dim('  Make sure the Safe address exists on this network and the transaction has been proposed.')
            );
          }
        } else {
          console.error(chalk.red(`\n✗ Error: ${error instanceof Error ? error.message : String(error)}`));
        }
        process.exit(1);
      }
    });

  return command;
}

/**
 * Parse nonce from string to number
 */
function parseNonce(value: string): number {
  const nonce = parseInt(value, 10);
  if (isNaN(nonce) || nonce < 0) {
    throw new Error(`Invalid nonce: ${value}. Must be a non-negative integer.`);
  }
  return nonce;
}
