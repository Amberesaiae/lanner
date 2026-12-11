// Network presets for the deploy scripts. Aevum Testnet values come from deployments/44005.json,
// the repo's one record of the network and its deployed contracts. Every value can be overridden by env.
import fs from 'node:fs';

const aevumFile = new URL('../../deployments/44005.json', import.meta.url);
const aevum = JSON.parse(fs.readFileSync(aevumFile, 'utf8'));

export const NETWORKS = {
  aevum: { chainId: aevum.chainId, ...aevum.network, token: aevum.token.address },
  local: { chainId: 31337, name: 'Local chain', rpcUrl: 'http://127.0.0.1:8545', explorerUrl: '', verifierUrl: '', nativeSymbol: 'ETH', token: '' },
};
