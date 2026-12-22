import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAddressBook } from '../address-book/AddressBookContext';
import type { AddressBookSafe } from '@shield3/sky-safe-core';

const NETWORK_LABELS: Record<string, string> = {
  ethereum: 'Ethereum Mainnet',
  base: 'Base',
  sepolia: 'Sepolia Testnet',
};

function getConfiguredSafeId(safe: AddressBookSafe): string {
  return `${safe.network}:${safe.address.toLowerCase()}`;
}

/**
 * The protocol decoders registered in this app, as advertised on the home page.
 *
 * One entry per decoder registered in TransactionAnalysis. Keep this list and
 * that registration in step — a decoder that runs but is not listed here leaves
 * a signer unable to tell whether a contract is covered. The `functions` groups
 * mirror the signatures each decoder's ABI declares.
 */
interface ProtocolDecoder {
  name: string;
  address: string;
  summary: string;
  /** Count shown in the disclosure heading — signatures, not names. */
  signatureCount: number;
  functions: Array<{ group: string; names: string }>;
  /** Optional protocol documentation. Omitted where no page exists. */
  docsUrl?: string;
}

const PROTOCOL_DECODERS: ProtocolDecoder[] = [
  {
    name: 'Sky Protocol: LockstakeEngine',
    address: '0xCe01C90dE7FD1bcFa39e237FE6D8D9F569e8A6a3',
    summary: 'Staking, borrowing, delegation and rewards on the Sky staking engine.',
    signatureCount: 13,
    functions: [
      { group: 'Urn management', names: 'open, hope, nope' },
      { group: 'Deposit and withdraw', names: 'lock, free, freeNoFee' },
      { group: 'Delegation and farming', names: 'selectVoteDelegate, selectFarm' },
      { group: 'Borrow and repay', names: 'draw, wipe, wipeAll' },
      { group: 'Rewards', names: 'getReward' },
      { group: 'Batch', names: 'multicall, with each call decoded' },
    ],
    docsUrl: 'https://developers.sky.money/protocol/rewards/staking-engine/#deployments',
  },
  {
    name: 'Sky Protocol: SPBEAM',
    address: '0x36B072ed8AFE665E3Aa6DaBa79Decbec63752b22',
    summary: 'Sets Sky stability fees and the savings rate within governance bounds. Rates show in percent and basis points.',
    signatureCount: 7,
    functions: [
      { group: 'Rate updates', names: 'set' },
      { group: 'Configuration', names: 'file (module-wide and per-rate)' },
      { group: 'Admin rights', names: 'rely, deny' },
      { group: 'Rate setters', names: 'kiss, diss' },
    ],
  },
  {
    name: 'Sky Protocol: StUsdsRateSetter',
    address: '0x30784615252B13E1DbE2bDf598627eaC297Bf4C5',
    summary: 'Sets the stUSDS savings rate, stability fee, debt ceiling and supply cap within governance bounds.',
    signatureCount: 7,
    functions: [
      { group: 'Rate and ceiling updates', names: 'set' },
      { group: 'Configuration', names: 'file (module-wide and per-rate)' },
      { group: 'Admin rights', names: 'rely, deny' },
      { group: 'Rate setters', names: 'kiss, diss' },
    ],
  },
  {
    name: 'Sky Protocol: PAS Configurator',
    address: '0xb7E61Df6CAb0A51E9A5dab1A7DD3f942dDe5b929',
    summary:
      'Sets PAU rate limits and runs staged controller actions. A rate limit shows its name and amount. A staged action to a PAU Controller shows its inner call.',
    signatureCount: 2,
    functions: [
      { group: 'Rate limits', names: 'setRateLimit' },
      { group: 'Staged actions', names: 'callControllerAction' },
    ],
  },
  {
    name: 'Sky Protocol: PAU AdministeredAgent',
    address: '0xdBD17832df0e57b1732cE1C84c652E820e549BAa',
    summary:
      'Allocator calls to the Grove PAU Controller and the second PAU Controller. Function names come from a frozen dispatch table, which the page checks against the chain. Also decodes the agent 0x1837505D104F7a6D8b7e19452610B0A3D652EF12.',
    signatureCount: 29,
    functions: [
      { group: 'Batch', names: 'batchCall, call' },
      { group: 'USDSFacet (both Controllers)', names: 'mint, burn, setVault' },
      { group: 'PSMFacet (both Controllers)', names: 'swapUSDCToUSDS, swapUSDSToUSDC' },
      { group: 'BasinFacet (Grove)', names: 'deposit, withdraw' },
      {
        group: 'UniswapV3Facet (Grove)',
        names:
          'swap, addLiquidity, removeLiquidity, setMaxSlippage, setMaxTickDelta, setTWAPSecondsAgo, setLiquidityLowerTickBound, setLiquidityUpperTickBound',
      },
      { group: 'AaveFacet (second Controller)', names: 'deposit, withdraw, setMaxSlippage' },
      {
        group: 'ERC4626Facet (second Controller)',
        names: 'deposit, withdraw, redeem, setMaxExchangeRate',
      },
      { group: 'TransferAssetFacet (second Controller)', names: 'transfer' },
      { group: 'CCTPFacet (second Controller)', names: 'transfer, setDomainParameters' },
      { group: 'NFATPrimeFacet (second Controller)', names: 'subscribe, withdraw, collect' },
      { group: 'Views', names: 'every wired view and pure function' },
    ],
    docsUrl: 'https://github.com/sky-ecosystem/diamond-pau',
  },
  {
    name: 'Sky Protocol: UsdsPsmWrapper',
    address: '0xA188EEC8F81263234dA3622A406892F3D630f98c',
    summary: 'Sells USDC for USDS, or buys USDC with USDS, at the Sky Peg Stability Module.',
    signatureCount: 2,
    functions: [{ group: 'PSM', names: 'sellGem, buyGem' }],
  },
  {
    name: 'Sky Protocol: MCD Jug',
    address: '0x19c0976f590D67707E62397C87829d896Dc0f1F1',
    summary: 'Updates the accrued stability fee of a collateral type.',
    signatureCount: 1,
    functions: [{ group: 'Stability fee', names: 'drip' }],
  },
  {
    name: 'CoW Protocol GPv2Settlement',
    address: '0x9008D19f58AAbD9eD0D60971565AA8510560ab41',
    summary:
      'Pre-signs or cancels a CoW Swap order on Ethereum, Base and Sepolia. The order details show when they match the order in the transaction.',
    signatureCount: 2,
    functions: [{ group: 'Orders', names: 'setPreSignature, invalidateOrder' }],
    docsUrl: 'https://docs.cow.fi',
  },
  {
    name: 'Morpho Bundler3 and GeneralAdapter1',
    address: '0x6566194141eefa99Af43Bb5Aa71460Ca2Dc90245',
    summary:
      'A Bundler3 call and every step in it, including the steps inside a GeneralAdapter1 flash loan. GeneralAdapter1: 0x4A6c312ec70E8747a587EE860a0353cd42Be0aE0.',
    signatureCount: 6,
    functions: [
      { group: 'Bundler3', names: 'multicall, reenter' },
      { group: 'GeneralAdapter1', names: 'morphoFlashLoan, erc20Transfer, erc20TransferFrom' },
      { group: 'Embedded Safe transaction', names: 'execTransaction' },
    ],
    docsUrl: 'https://github.com/morpho-org/bundler3',
  },
  {
    name: '1inch AggregationRouterV6 limit orders',
    address: '0x111111125421cA6dc452d289314280a0f8842A65',
    summary: 'Limit-order fills: what the sender gives and receives, the order signer, the expiry and the allowed taker.',
    signatureCount: 2,
    functions: [{ group: 'Fills', names: 'fillOrder, fillContractOrder' }],
  },
];

function DecoderCard({ decoder }: { decoder: ProtocolDecoder }) {
  return (
    <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
      <h4 className="font-semibold text-blue-900 mb-2">{decoder.name}</h4>
      <p className="text-sm text-blue-800 mb-2">{decoder.summary}</p>
      <p className="text-xs font-mono text-blue-700 mb-3 break-all">{decoder.address}</p>
      <div className="flex gap-2 mb-3 flex-wrap">
        <a
          href={`https://etherscan.io/address/${decoder.address}`}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-100 rounded hover:bg-blue-200 transition-colors"
        >
          View on Etherscan ↗
        </a>
        {decoder.docsUrl && (
          <a
            href={decoder.docsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-100 rounded hover:bg-blue-200 transition-colors"
          >
            Protocol Docs ↗
          </a>
        )}
      </div>
      <details className="text-sm text-blue-800">
        <summary className="cursor-pointer font-medium hover:text-blue-900">
          Supported functions ({decoder.signatureCount} signatures)
        </summary>
        <ul className="mt-2 ml-4 space-y-1 list-disc">
          {decoder.functions.map((f) => (
            <li key={f.group}>
              <strong>{f.group}:</strong> {f.names}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export default function Home() {
  const navigate = useNavigate();
  const { mySafes } = useAddressBook();
  const [address, setAddress] = useState('');
  const [network, setNetwork] = useState('ethereum');
  const [selectedConfiguredSafeId, setSelectedConfiguredSafeId] = useState('');
  const configuredSafes = (mySafes?.safes ?? []).filter((safe) => safe.status === 'active');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedAddress = address.trim();
    if (trimmedAddress) {
      navigate(`/safe/${network}/${trimmedAddress}`);
    }
  };

  const handleConfiguredSafeChange = (id: string) => {
    setSelectedConfiguredSafeId(id);
    const configuredSafe = configuredSafes.find((item) => getConfiguredSafeId(item) === id);
    if (!configuredSafe) {
      return;
    }

    setNetwork(configuredSafe.network);
    setAddress(configuredSafe.address);
  };

  const clearSelectedConfiguredSafe = () => {
    if (selectedConfiguredSafeId) {
      setSelectedConfiguredSafeId('');
    }
  };

  return (
    <div className="max-w-2xl mx-auto">
      <div className="mb-8">
        <h2 className="text-3xl font-bold mb-4">Verify Safe Transactions</h2>
        <p className="text-gray-600 mb-4">
          Enter a Safe address to view and verify transactions. This tool independently calculates transaction hashes
          using EIP-712, allowing you to verify what you see on your hardware wallet.
        </p>
        <p className="text-gray-600 mb-4">
          To check a transaction before you propose it, open the Safe and select Paste a transaction.
        </p>
        <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
          <p className="text-sm text-yellow-800">
            <strong>Why verify?</strong> A hardware wallet shows the chain ID and the Safe address, then the message
            hash. Some devices also show the domain hash. Compare these values with this page. Compare the safeTxHash
            with Safe&apos;s Hashes tab.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {configuredSafes.length > 0 && (
          <div className="border border-gray-200 rounded-lg p-4 bg-gray-50">
            <label htmlFor="configured-safe" className="block text-sm font-medium mb-2">
              My Safes
            </label>
            <select
              id="configured-safe"
              value={selectedConfiguredSafeId}
              onChange={(e) => handleConfiguredSafeChange(e.target.value)}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            >
              <option value="">Select one of My Safes...</option>
              {configuredSafes.map((configuredSafe) => (
                <option key={getConfiguredSafeId(configuredSafe)} value={getConfiguredSafeId(configuredSafe)}>
                  {configuredSafe.label} - {NETWORK_LABELS[configuredSafe.network] ?? configuredSafe.network} -{' '}
                  {configuredSafe.address}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label htmlFor="network" className="block text-sm font-medium mb-2">
            Network
          </label>
          <select
            id="network"
            value={network}
            onChange={(e) => {
              clearSelectedConfiguredSafe();
              setNetwork(e.target.value);
            }}
            className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
          >
            <option value="ethereum">Ethereum Mainnet</option>
            <option value="base">Base</option>
            <option value="sepolia">Sepolia Testnet</option>
          </select>
        </div>

        <div>
          <label htmlFor="address" className="block text-sm font-medium mb-2">
            Safe Address
          </label>
          <input
            id="address"
            type="text"
            value={address}
            onChange={(e) => {
              clearSelectedConfiguredSafe();
              setAddress(e.target.value);
            }}
            placeholder="0x..."
            className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            pattern="^0x[a-fA-F0-9]{40}$"
            required
          />
          <p className="text-sm text-gray-500 mt-1">Enter a valid Ethereum address</p>
        </div>

        <button
          type="submit"
          className="w-full bg-blue-600 text-white py-3 px-4 rounded-lg font-medium hover:bg-blue-700 focus:ring-2 focus:ring-blue-500 focus:ring-offset-2"
        >
          View Transactions
        </button>
      </form>

      <div className="mt-12 pt-8 border-t">
        <h3 className="text-lg font-semibold mb-4">Integrated Protocol Decoders</h3>
        <div className="space-y-4">
          {PROTOCOL_DECODERS.map((decoder) => (
            <DecoderCard key={decoder.address} decoder={decoder} />
          ))}
        </div>
        <p className="text-sm text-gray-500 mt-4">More protocol decoders coming soon. Contributions welcome!</p>
      </div>
    </div>
  );
}
