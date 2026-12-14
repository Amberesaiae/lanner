import '../styles/payee.css';
import '../styles/pq.css';
import { Link, useNavigate } from 'react-router-dom';
import { IconButton } from '../ui/primitives';
import { useApp } from '../state/app';
import { payeeProofsAddress } from '../pq/ui';

/** Published deployment on Aevum testnet (deployments/44005.json). Config addresses win when set. */
const DEPLOYED = {
  chainId: 44005,
  explorerUrl: 'https://explorer-test.qday.info',
  token: '0x456569838f1d43009A91ebA4263147Afd7233483',
  payeeRegistry: '0x1E7866FB781F85E66196cC354D58Dc4165Ca93ed',
  router: '0x5CD6c7332Ef056675b4de053eA419bC9311dC15d',
  identityRegistry: '0xC3c723dD4873A60f52c33C4179dD9906097D95a8',
  compiler: 'solc 0.8.24 · EVM paris · optimizer 200 runs',
} as const;

const ROWS = [
  { key: 'payeeRegistry', name: 'PayeeRegistry', what: 'Which wallet each payee signed' },
  { key: 'router', name: 'Router', what: 'Pays only registered wallets, within limits' },
  { key: 'identityRegistry', name: 'IdentityRegistry', what: 'The agent’s on-chain identity' },
  { key: 'token', name: 'Test token (tUSD8)', what: 'Testnet money used for payments' },
] as const;

export function Contracts() {
  const nav = useNavigate();
  const back = () => { if ((window.history.state?.idx ?? 0) > 0) nav(-1); else nav('/'); };
  const { config } = useApp().services;
  const explorer = config.network.explorerUrl ?? (config.network.chainId === DEPLOYED.chainId ? DEPLOYED.explorerUrl : undefined);
  const addr = (k: (typeof ROWS)[number]['key']) => config.contracts[k] ?? (config.network.chainId === DEPLOYED.chainId ? DEPLOYED[k] : undefined);
  const proofs = payeeProofsAddress();
  return (
    <div className="screen py">
      <div className="py-top"><IconButton icon="back" label="Back" onClick={back} /><Link to="/" className="brand">Lanner</Link><div className="sp" /><span className="py-net">Contracts</span></div>
      <div style={{ padding: '0 20px 24px' }}>
      <h1 className="t-title" style={{ fontSize: 30 }}>Contracts</h1>
      <p className="t-body">What Lanner runs on {config.network.name} (chain {config.network.chainId}).</p>
      <ul className="pq-contracts">
        {ROWS.map((r) => {
          const a = addr(r.key);
          return (
            <li key={r.key}>
              <b>{r.name}</b><small>{r.what}</small>
              {a ? <>
                <div className="mono">{a}</div>
                <small>Source verified on the Aevum explorer (Blockscout) · {DEPLOYED.compiler}</small>
                {explorer && <a href={`${explorer}/address/${a}`} target="_blank" rel="noreferrer">Open in explorer ↗</a>}
              </> : <small>Not configured</small>}
            </li>
          );
        })}
        <li>
          <b>PayeeProofs</b><small>Anchors quantum-safe payee confirmations</small>
          {proofs ? <>
            <div className="mono">{proofs}</div>
            {explorer && <a href={`${explorer}/address/${proofs}`} target="_blank" rel="noreferrer">Open in explorer ↗</a>}
          </> : <small>Not deployed yet</small>}
        </li>
      </ul>
      </div>
    </div>
  );
}
