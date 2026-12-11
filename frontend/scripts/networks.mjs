// Network presets. Values for Aevum Testnet come from QDay's published guide
// (https://qday.io/news/aevum-testnet-getting-started). Every value can be overridden by env.
export const NETWORKS = {
  aevum: {
    chainId: 44005,
    name: 'QDay Aevum Testnet',
    rpcUrl: 'https://rpc-test.qday.info',
    explorerUrl: 'https://explorer-test.qday.info',
    verifierUrl: 'https://explorer-test.qday.info/api',
    nativeSymbol: 'tQDAY',
    /** The challenge's test stablecoin (6 decimals). */
    token: '0x456569838f1d43009A91ebA4263147Afd7233483',
  },
  local: { chainId: 31337, name: 'Local chain', rpcUrl: 'http://127.0.0.1:8545', explorerUrl: '', verifierUrl: '', nativeSymbol: 'ETH', token: '' },
};
