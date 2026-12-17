/**
 * Well-known contracts on Ethereum mainnet (chainId 1).
 * Add a new contract by appending an entry to the array.
 */

import type { NetworkContract } from './types.js';

export const CONTRACTS: NetworkContract[] = [
  // Sky Protocol — core contracts
  {
    address: '0xCe01C90dE7FD1bcFa39e237FE6D8D9F569e8A6a3',
    label: 'LockstakeEngine',
    description: 'LockstakeEngine: Sky contract that manages positions of locked SKY, USDS debt and staking rewards.',
    category: 'protocol',
  },
  {
    address: '0x36B072ed8AFE665E3Aa6DaBa79Decbec63752b22',
    label: 'SPBEAM',
    description: 'SPBEAM: Sky Stability Parameter Bounded External Access Module (SPBEAM) that sets stability fees and the savings rate within governance bounds.',
    category: 'protocol',
  },
  {
    address: '0x30784615252B13E1DbE2bDf598627eaC297Bf4C5',
    label: 'StUsdsRateSetter',
    description: 'StUsdsRateSetter: Sky contract that sets the stUSDS savings rate, ilk duty, debt ceiling and supply cap within governance bounds.',
    category: 'protocol',
  },
  {
    address: '0xb7E61Df6CAb0A51E9A5dab1A7DD3f942dDe5b929',
    label: 'PAS Configurator',
    description:
      'PAS Configurator: Sky Parallelized Allocation System (PAS) contract that changes PAU rate limits within governance ceilings and executes pre-staged controller actions.',
    category: 'protocol',
  },
  {
    address: '0x1A1879E66547F90bfF87D45A5b0335950E019E02',
    label: 'PAS BeamState',
    description:
      'PAS BeamState: Sky Parallelized Allocation System (PAS) contract that stores cBEAM pairings, the hop cooldown, the maxChange multiplier, rate-limit defaults and the stop flag.',
    category: 'protocol',
  },
  {
    address: '0xE016Ae733A77Ba77E7907aAA749394Fc5e75C0e1',
    label: 'Grove RateLimits',
    description:
      'Grove RateLimits: RateLimits contract of the Grove PAU. The Grove cBEAM Safe calls setRateLimit on it.',
    category: 'protocol',
  },
  // PAU Controllers and AdministeredAgents. Addresses and roles from
  // packages/core/src/decoders/PAU.md, Contracts: Grove's from
  // grove-labs/grove-address-registry, the second pair from its
  // AccessControls ALLOCATOR_ROLE member. Each is verified on Sourcify.
  {
    address: '0xbf83F5974B932c7D842254042717D6A2706CE5eE',
    label: 'Grove PAU Controller',
    description:
      'Grove PAU Controller: Controller of the Grove Sky Parallelized Allocation Unit (PAU). It delegatecalls a facet for each wired call selector.',
    category: 'protocol',
  },
  {
    address: '0x24169Afb34fAe4D4356BC54Bd80319131e35ca38',
    label: 'PAU Controller',
    description:
      'PAU Controller: Controller of a second Sky Parallelized Allocation Unit (PAU). It delegatecalls a facet for each wired call selector. The PAU AdministeredAgent holds its ALLOCATOR_ROLE.',
    category: 'protocol',
  },
  {
    address: '0xdBD17832df0e57b1732cE1C84c652E820e549BAa',
    label: 'Grove PAU AdministeredAgent',
    description:
      'Grove PAU AdministeredAgent: The Grove allocator Safe calls it. It forwards each call to the target in the call. It holds ALLOCATOR_ROLE on the Grove PAU Controller.',
    category: 'protocol',
  },
  {
    address: '0x1837505D104F7a6D8b7e19452610B0A3D652EF12',
    label: 'PAU AdministeredAgent',
    description:
      'PAU AdministeredAgent: An allocator Safe calls it. It forwards each call to the target in the call. It holds ALLOCATOR_ROLE on the PAU Controller.',
    category: 'protocol',
  },
  {
    address: '0xf08943f817e1F902dEbC884c7B19Ea5764594Ac9',
    label: 'JTRSY Grove Basin',
    description:
      'JTRSY Grove Basin: Grove Basin for JTRSY. Operand of the LIMIT_BASIN_DEPOSIT and LIMIT_BASIN_WITHDRAW rate-limit keys.',
    category: 'protocol',
  },
  {
    address: '0xCBa428fB052B365557DAf52b744DFfF20d5FbEdD',
    label: 'BUIDL Grove Basin',
    description:
      'BUIDL Grove Basin: Grove Basin for BUIDL. Operand of the LIMIT_BASIN_DEPOSIT and LIMIT_BASIN_WITHDRAW rate-limit keys.',
    category: 'protocol',
  },
  {
    address: '0xbAFeAd7c60Ea473758ED6c6021505E8BBd7e8E5d',
    label: 'Uniswap v3 AUSD/USDC',
    description:
      'Uniswap v3 AUSD/USDC: Uniswap v3 pool of the Grove PAU. Operand of the LIMIT_UNISWAP_V3_DEPOSIT, LIMIT_UNISWAP_V3_WITHDRAW and LIMIT_UNISWAP_V3_SWAP rate-limit keys.',
    category: 'protocol',
  },
  {
    address: '0xBE8E3e3618f7474F8cB1d074A26afFef007E98FB',
    label: 'MCD_Pause_proxy',
    description: 'MCD_Pause_proxy: Sky governance pause proxy that executes passed governance spells.',
    category: 'protocol',
  },
  {
    address: '0x19c0976f590D67707E62397C87829d896Dc0f1F1',
    label: 'MCD Jug',
    description: 'MCD Jug: Sky contract that accrues the stability fee of each collateral type in the MCD Vat.',
    category: 'protocol',
  },
  {
    address: '0x38E4254bD82ED5Ee97CD1C4278FAae748d998865',
    label: 'StakingRewards (USDS)',
    description: 'StakingRewards (USDS): Sky staking farm that pays rewards in USDS.',
    category: 'protocol',
  },
  {
    address: '0xB44C2Fb4181D7Cb06bdFf34A46FdFe4a259B40Fc',
    label: 'StakingRewards (SKY)',
    description: 'StakingRewards (SKY): Sky staking farm that pays rewards in SKY.',
    category: 'protocol',
  },
  {
    address: '0xA188EEC8F81263234dA3622A406892F3D630f98c',
    label: 'UsdsPsmWrapper',
    description: 'UsdsPsmWrapper: Sky contract that swaps USDC and USDS at the Sky Peg Stability Module (PSM).',
    category: 'protocol',
  },

  // Sky Protocol — tokens
  {
    address: '0x56072C95FAA701256059aa122697B133aDEd9279',
    label: 'SKY',
    description: 'SKY: Sky governance token.',
    category: 'token',
    decimals: 18,
  },
  {
    address: '0xdC035D45d973E3EC169d2276DDab16f1e407384F',
    label: 'USDS',
    description: 'USDS: Sky USD stablecoin.',
    category: 'token',
    decimals: 18,
  },
  {
    address: '0xa3931d71877C0E7a3148CB7Eb4463524FEc27fbD',
    label: 'sUSDS',
    description: 'sUSDS: Sky Savings USDS, a yield-bearing token.',
    category: 'token',
    decimals: 18,
  },
  {
    address: '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2',
    label: 'MKR',
    description: 'MKR: Maker governance token, convertible to SKY.',
    category: 'token',
    decimals: 18,
  },
  {
    address: '0x83F20F44975D03b1b09e64809B757c47f942BEeA',
    label: 'sDAI',
    description: 'sDAI: Savings DAI, a yield-bearing token.',
    category: 'token',
    decimals: 18,
  },

  // CoW Protocol
  {
    address: '0x9008D19f58AAbD9eD0D60971565AA8510560ab41',
    label: 'GPv2Settlement',
    description: 'GPv2Settlement: CoW Protocol settlement contract, also labeled "CoW Protocol (SWAP)".',
    category: 'protocol',
  },
  {
    address: '0xfdaFc9d1902f4e0b84f65F49f244b32b31013b74',
    label: 'ComposableCoW',
    description: 'ComposableCoW: CoW Protocol conditional-order framework.',
    category: 'protocol',
  },
  {
    address: '0x6cF1e9cA41f7611dEf408122793c358a3d11E5a5',
    label: 'ComposableCoW (TWAP)',
    description: 'ComposableCoW (TWAP): CoW Protocol time-weighted average price (TWAP) order handler.',
    category: 'protocol',
  },

  // Morpho
  {
    address: '0x6566194141eefa99Af43Bb5Aa71460Ca2Dc90245',
    label: 'Morpho Bundler3',
    description: 'Morpho Bundler3: Morpho contract that executes a list of steps in one transaction.',
    category: 'protocol',
  },
  {
    address: '0x4A6c312ec70E8747a587EE860a0353cd42Be0aE0',
    label: 'Morpho GeneralAdapter1',
    description: 'Morpho GeneralAdapter1: Morpho Bundler3 adapter that transfers tokens and borrows Morpho flash loans.',
    category: 'protocol',
  },

  // 1inch
  {
    address: '0x111111125421cA6dc452d289314280a0f8842A65',
    label: '1inch AggregationRouterV6',
    description: '1inch AggregationRouterV6: 1inch router that swaps tokens and fills signed 1inch limit orders.',
    category: 'protocol',
  },

  // Other stablecoins
  {
    address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
    label: 'USDC',
    description: 'USDC: Circle USD stablecoin.',
    category: 'token',
    decimals: 6,
  },
  {
    address: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
    label: 'USDT',
    description: 'USDT: Tether USD stablecoin.',
    category: 'token',
    decimals: 6,
  },
  {
    address: '0x6B175474E89094C44Da98b954EedeAC495271d0F',
    label: 'DAI',
    description: 'DAI: MakerDAO DAI stablecoin.',
    category: 'token',
    decimals: 18,
  },
  {
    address: '0x00000000eFE302BEAA2b3e6e1b18d08D69a9012a',
    label: 'AUSD',
    description: 'AUSD: Agora USD stablecoin.',
    category: 'token',
    decimals: 6,
  },
  {
    address: '0x6c3ea9036406852006290770BEdFcAbA0e23A0e8',
    label: 'PYUSD',
    description: 'PYUSD: PayPal USD stablecoin issued by Paxos.',
    category: 'token',
    decimals: 6,
  },
  {
    address: '0x40D16FC0246aD3160Ccc09B8D0D3A2cD28aE6C2f',
    label: 'GHO',
    description: 'GHO: Aave USD stablecoin.',
    category: 'token',
    decimals: 18,
  },
  {
    address: '0x4c9EDD5852cd905f086C759E8383e09bff1E68B3',
    label: 'USDe',
    description: 'USDe: Ethena synthetic USD.',
    category: 'token',
    decimals: 18,
  },
  {
    address: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497',
    label: 'sUSDe',
    description: 'sUSDe: Ethena Staked USDe, a yield-bearing token.',
    category: 'token',
    decimals: 18,
  },

  // Wrapped natives
  {
    address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    label: 'WETH',
    description: 'WETH: Wrapped Ether (WETH9).',
    category: 'token',
    decimals: 18,
  },

  // Wrapped BTC
  {
    address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599',
    label: 'WBTC',
    description: 'WBTC: Wrapped Bitcoin (BitGo).',
    category: 'token',
    decimals: 8,
  },
  {
    address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
    label: 'cbBTC',
    description: 'cbBTC: Coinbase Wrapped BTC.',
    category: 'token',
    decimals: 8,
  },

  // Major LSTs
  {
    address: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84',
    label: 'stETH',
    description: 'stETH: Lido Staked Ether.',
    category: 'token',
    decimals: 18,
  },
  {
    address: '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0',
    label: 'wstETH',
    description: 'wstETH: Lido Wrapped Staked Ether.',
    category: 'token',
    decimals: 18,
  },
];
