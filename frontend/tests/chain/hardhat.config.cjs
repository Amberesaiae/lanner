/** Minimal config: we only use `hardhat node` as a local EVM. Contracts are compiled by tests/chain/compile.ts. */
module.exports = { solidity: '0.8.24', networks: { hardhat: { chainId: 31337, hardfork: 'shanghai', mining: { auto: true } } } };
