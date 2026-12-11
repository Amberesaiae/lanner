// Quantum-safe confirmation UI: the payee's optional step, and the owner/receipt badge.
import { useEffect, useState } from 'react';
import { encodeFunctionData } from 'viem';
import '../styles/pq.css';
import { Button } from '../ui/primitives';
import { useApp } from '../state/app';
import { short } from '../domain/format';
import type { Address } from '../domain/types';
import { loadPq, checkProof, getProof, saveProof, PQ_SECRET_KEY_PREFIX, type Hex, type PqCheck, type StoredProof } from './index';

export const payeeProofsAddress = (): Address | null => {
  const v = (import.meta.env.VITE_PAYEE_PROOFS_ADDRESS ?? '').trim();
  return /^0x[0-9a-fA-F]{40}$/.test(v) ? (v as Address) : null;
};

const ANCHOR_ABI = [{ type: 'function', name: 'anchor', stateMutability: 'nonpayable', inputs: [{ name: 'pqKeyHash', type: 'bytes32' }, { name: 'statementHash', type: 'bytes32' }], outputs: [] }] as const;

type Eip1193 = { request(a: { method: string; params?: unknown[] }): Promise<unknown> };

/** Chain mode: the payee's wallet sends PayeeProofs.anchor(pqKeyHash, statementHash). */
async function anchorOnChain(contract: Address, from: Address, p: StoredProof): Promise<Hex> {
  const eth = (window as unknown as { ethereum?: Eip1193 }).ethereum;
  if (!eth) throw new Error('No wallet to send the anchor from');
  const data = encodeFunctionData({ abi: ANCHOR_ABI, functionName: 'anchor', args: [p.keyHash, p.statementHash] });
  return (await eth.request({ method: 'eth_sendTransaction', params: [{ from, to: contract, data }] })) as Hex;
}

export function PqConfirm({ payee, payoutWallet, nonce }: { payee: Address; payoutWallet: Address; nonce: bigint }) {
  const app = useApp();
  const { config, demo } = app.services;
  const [proof, setProof] = useState<StoredProof | null>(() => getProof(payee));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const current = proof && proof.statement.payoutWallet.toLowerCase() === payoutWallet.toLowerCase() ? proof : null;

  async function create() {
    setBusy(true);
    setErr(null);
    try {
      const api = await loadPq();
      const keyName = PQ_SECRET_KEY_PREFIX + payee.toLowerCase();
      let secretKey = localStorage.getItem(keyName) as Hex | null;
      const seed = new Uint8Array(32);
      if (secretKey) seed.set(secretKey.slice(2).match(/../g)!.map((h) => parseInt(h, 16)));
      else crypto.getRandomValues(seed);
      const kp = api.keygen(seed);
      secretKey = kp.secretKey;
      localStorage.setItem(keyName, secretKey);
      const statement = { chainId: config.network.chainId, payee, payoutWallet, nonce: Number(nonce), issuedAt: app.now };
      const p: StoredProof = {
        statement,
        publicKey: kp.publicKey,
        signature: api.sign(secretKey, statement),
        statementHash: api.statementHash(statement),
        keyHash: api.keyHash(kp.publicKey),
        anchor: { kind: 'none' },
      };
      const contract = payeeProofsAddress();
      if (demo) p.anchor = { kind: 'simulated', at: app.now };
      else if (contract) p.anchor = { kind: 'onchain', contract, txHash: await anchorOnChain(contract, payoutWallet, p) };
      saveProof(p);
      setProof(p);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="pq-card" aria-label="Quantum-safe confirmation">
      <h3>Add quantum-safe confirmation <span className="pq-tag">Optional</span></h3>
      {!current ? (
        <>
          <p>Lanner makes a second key in this browser (ML-DSA-65) and signs: “{short(payee)} is paid at {short(payoutWallet)} on chain {config.network.chainId}”. The key stays on this device.</p>
          <p>Your money still moves with your normal wallet signature. This is an extra proof the business can check.</p>
          <Button variant="ink" loading={busy} onClick={create}>Add quantum-safe confirmation</Button>
        </>
      ) : (
        <>
          <p>Signed in this browser. The key stays on this device.</p>
          <div className="t-lbl">Proof id</div>
          <div className="pq-id">{current.statementHash}</div>
          <p>
            {current.anchor.kind === 'simulated' && 'Recorded on the simulated demo chain (not a real transaction).'}
            {current.anchor.kind === 'onchain' && `Anchored by your wallet: ${short(current.anchor.txHash)}.`}
            {current.anchor.kind === 'none' && 'Kept off-chain: not anchored yet.'}
          </p>
        </>
      )}
      {err && <p role="alert">Couldn’t add it: {err}</p>}
    </section>
  );
}

export function PqBadge({ payee, wallet }: { payee: Address | null | undefined; wallet: Address | null | undefined }) {
  const app = useApp();
  const [res, setRes] = useState<PqCheck | null>(null);
  useEffect(() => {
    let live = true;
    const proof = payee ? getProof(payee) : null;
    if (!proof || !wallet) { setRes({ status: 'none' }); return; }
    loadPq().then((api) => { if (live) setRes(checkProof(api, proof, wallet, app.services.config.network.chainId)); }, () => live && setRes({ status: 'failed', reason: 'could not load the checker' }));
    return () => { live = false; };
  }, [payee, wallet, app.services.config.network.chainId]);
  if (!res) return null;
  const extra = 'The money still moves with the normal wallet signature; this is an extra proof.';
  if (res.status === 'verified')
    return (
      <div className="pq-badge ok" role="status"><span className="dot" aria-hidden /><span><b>Quantum-safe confirmation verified</b><small>The payee signed this wallet with a post-quantum key (ML-DSA-65), checked in this browser{res.proof.anchor.kind === 'simulated' ? ', recorded on the simulated chain' : res.proof.anchor.kind === 'none' ? ', not anchored yet' : ''}. {extra}</small></span></div>
    );
  if (res.status === 'failed')
    return <div className="pq-badge bad" role="status"><span className="dot" aria-hidden /><span><b>Quantum-safe confirmation does not match</b><small>{res.reason}. {extra}</small></span></div>;
  return <div className="pq-badge" role="status"><span className="dot" aria-hidden /><span><b>No quantum-safe confirmation</b><small>{extra}</small></span></div>;
}
