import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HARDHAT_PORT = 8599;
let node: ChildProcess | undefined;

const rpc = async (method: string) => {
  const r = await fetch(`http://127.0.0.1:${HARDHAT_PORT}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: [] }) });
  return r.json();
};

/** Starts a throwaway local EVM (`hardhat node`) for the chain conformance tests. */
export async function setup() {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  node = spawn('npx', ['hardhat', '--config', 'hardhat.config.cjs', 'node', '--port', String(HARDHAT_PORT)], { cwd: dir, stdio: 'ignore' });
  for (let i = 0; i < 80; i++) {
    try {
      await rpc('eth_chainId');
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  throw new Error('hardhat node did not start');
}

export async function teardown() {
  node?.kill('SIGTERM');
}
