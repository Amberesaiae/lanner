// Deploys PayeeRegistry, SpritePayRouter and IdentityRegistry. Used by the CLI (deploy.mjs) and the smoke test.
import { createPublicClient, createWalletClient, defineChain, erc20Abi, formatEther, http, isAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { compileContracts } from './compile.mjs';

export function chainFor({ chainId, name, rpcUrl, nativeSymbol = 'ETH' }) {
  return defineChain({ id: chainId, name, nativeCurrency: { name: nativeSymbol, symbol: nativeSymbol, decimals: 18 }, rpcUrls: { default: { http: [rpcUrl] } } });
}

/**
 * @param {{ rpcUrl: string, chainId: number, name?: string, nativeSymbol?: string, privateKey: `0x${string}`,
 *           token?: `0x${string}`, deployMockToken?: boolean, log?: (s: string) => void }} o
 */
export async function deploy(o) {
  const log = o.log ?? (() => {});
  const chain = chainFor({ chainId: o.chainId, name: o.name ?? `chain ${o.chainId}`, rpcUrl: o.rpcUrl, nativeSymbol: o.nativeSymbol });
  const pub = createPublicClient({ chain, transport: http(o.rpcUrl), pollingInterval: 250 });
  const account = privateKeyToAccount(o.privateKey);
  const wallet = createWalletClient({ account, chain, transport: http(o.rpcUrl) });

  // Refuse to send anything to the wrong chain or from an empty account.
  const actualChain = await pub.getChainId();
  if (actualChain !== o.chainId) throw new Error(`RPC is on chain ${actualChain}, expected ${o.chainId}. Nothing was sent.`);
  const balance = await pub.getBalance({ address: account.address });
  log(`deployer ${account.address} · balance ${formatEther(balance)} ${o.nativeSymbol ?? ''}`);
  if (balance === 0n) throw new Error('The deployer has no gas. Fund it from the faucet first. Nothing was sent.');

  const art = compileContracts();
  const txs = {};
  const send = async (label, a, args = []) => {
    const hash = await wallet.deployContract({ abi: a.abi, bytecode: a.bytecode, args });
    log(`${label}: tx ${hash}`);
    const r = await pub.waitForTransactionReceipt({ hash });
    if (r.status !== 'success' || !r.contractAddress) throw new Error(`${label} deployment failed (tx ${hash})`);
    txs[label] = { hash, block: Number(r.blockNumber) };
    log(`${label}: ${r.contractAddress}`);
    return r.contractAddress;
  };

  let token = o.token;
  if (o.deployMockToken) token = await send('MockERC20', art.MockERC20);
  if (!token || !isAddress(token)) throw new Error('No token address. Pass the tUSD8 address, or deploy a mock token on a local chain.');
  const [symbol, decimals] = await Promise.all([
    pub.readContract({ address: token, abi: erc20Abi, functionName: 'symbol' }),
    pub.readContract({ address: token, abi: erc20Abi, functionName: 'decimals' }),
  ]);
  log(`token ${token} · ${symbol}, ${decimals} decimals`);

  const startBlock = await pub.getBlockNumber();
  const payeeRegistry = await send('PayeeRegistry', art.PayeeRegistry);
  const router = await send('SpritePayRouter', art.SpritePayRouter, [token, payeeRegistry]);
  const identityRegistry = await send('IdentityRegistry', art.IdentityRegistry);

  // Read back what the router was wired to: the destination of every payment depends on it.
  const [rToken, rRegistry] = await Promise.all([
    pub.readContract({ address: router, abi: art.SpritePayRouter.abi, functionName: 'token' }),
    pub.readContract({ address: router, abi: art.SpritePayRouter.abi, functionName: 'registry' }),
  ]);
  if (rToken.toLowerCase() !== token.toLowerCase() || rRegistry.toLowerCase() !== payeeRegistry.toLowerCase()) throw new Error('Router wiring check failed');

  return {
    chainId: o.chainId, deployer: account.address, deployBlock: Number(startBlock),
    token: { address: token, symbol, decimals },
    contracts: { payeeRegistry, router, identityRegistry, ...(o.deployMockToken ? { mockToken: token } : {}) },
    txs, compiler: { solc: '0.8.x via solc-js', evmVersion: 'paris', optimizerRuns: 200 },
  };
}

/** The frontend env for a deployment. */
export function envLines(d, n) {
  return [
    'VITE_DATA_SOURCE=chain',
    `VITE_CHAIN_ID=${d.chainId}`,
    `VITE_CHAIN_NAME=${n.name}`,
    `VITE_NATIVE_SYMBOL=${n.nativeSymbol}`,
    `VITE_RPC_URL=${n.rpcUrl}`,
    ...(n.explorerUrl ? [`VITE_EXPLORER_URL=${n.explorerUrl}`] : []),
    `VITE_TOKEN_ADDRESS=${d.token.address}`,
    `VITE_ROUTER_ADDRESS=${d.contracts.router}`,
    `VITE_PAYEE_REGISTRY_ADDRESS=${d.contracts.payeeRegistry}`,
    `VITE_IDENTITY_REGISTRY_ADDRESS=${d.contracts.identityRegistry}`,
    `VITE_DEPLOY_BLOCK=${d.deployBlock}`,
  ];
}

/** forge commands to verify each contract on a Blockscout explorer. */
export function verifyCommands(d, n) {
  if (!n.verifierUrl) return [];
  const base = `forge verify-contract --chain-id ${d.chainId} --verifier blockscout --verifier-url ${n.verifierUrl}`;
  return [
    `${base} ${d.contracts.payeeRegistry} src/PayeeRegistry.sol:PayeeRegistry`,
    `${base} ${d.contracts.router} src/SpritePayRouter.sol:SpritePayRouter --constructor-args $(cast abi-encode "constructor(address,address)" ${d.token.address} ${d.contracts.payeeRegistry})`,
    `${base} ${d.contracts.identityRegistry} src/IdentityRegistry.sol:IdentityRegistry`,
  ];
}
