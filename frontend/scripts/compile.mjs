// Compiles ../contracts/src with solc-js (no Foundry needed). Used by gen-abi and the chain tests.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import solc from 'solc';

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(here, '../../contracts/src');
const FILES = ['MockERC20.sol', 'PayeeRegistry.sol', 'SpritePayRouter.sol', 'IdentityRegistry.sol'];
/** Test-only contracts (never deployed by the deploy script). */
const TEST_FILES = {
  'mocks/OddERC20.sol': path.resolve(here, '../../contracts/test/mocks/OddERC20.sol'),
  'mocks/MockSmartWallet.sol': path.resolve(here, '../../contracts/test/mocks/MockSmartWallet.sol'),
  'mocks/MockSmartWalletFactory.sol': path.resolve(here, '../../contracts/test/mocks/MockSmartWalletFactory.sol'),
};

export function compileContracts() {
  const sources = Object.fromEntries([
    ...FILES.map((f) => [f, { content: fs.readFileSync(path.join(srcDir, f), 'utf8') }]),
    ...Object.entries(TEST_FILES).map(([k, f]) => [k, { content: fs.readFileSync(f, 'utf8') }]),
  ]);
  const out = JSON.parse(
    solc.compile(JSON.stringify({
      language: 'Solidity',
      sources,
      settings: { evmVersion: 'paris', optimizer: { enabled: true, runs: 200 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
    })),
  );
  const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const pick = (name) => {
    const file = Object.keys(out.contracts).find((k) => out.contracts[k][name]);
    const c = out.contracts[file][name];
    return { abi: c.abi, bytecode: `0x${c.evm.bytecode.object}` };
  };
  return { MockERC20: pick('MockERC20'), PayeeRegistry: pick('PayeeRegistry'), SpritePayRouter: pick('SpritePayRouter'), IdentityRegistry: pick('IdentityRegistry'), OddERC20: pick('OddERC20'), MockSmartWallet: pick('MockSmartWallet'), MockSmartWalletFactory: pick('MockSmartWalletFactory') };
}
