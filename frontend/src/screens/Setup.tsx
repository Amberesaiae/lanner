import { useEffect, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { isAddress } from 'viem';
import { Art, Button, Chip, Field, IconButton, Stepper } from '../ui/primitives';
import { WalletChip } from '../ui/wallet';
import { LimitsSheet } from './LimitsSheet';
import { Loading } from '../ui/shell';
import { useApp } from '../state/app';
import { useToast } from '../ui/shell';
import { short } from '../domain/format';
import type { Address } from '../domain/types';

export function Setup() {
  const { snapshot, services, actions, view, phase } = useApp();
  const nav = useNavigate();
  const toast = useToast();
  const builtIn = services.agent?.account() ?? null;
  const demo = !!services.demo;
  const [name, setName] = useState(snapshot.businessName ?? '');
  const [agent, setAgent] = useState<string>(snapshot.agentAddress ?? builtIn ?? '');
  const [step, setStep] = useState<1 | 2 | 3>(snapshot.businessName ? (snapshot.agentAddress ? 3 : 2) : 1);
  const [sheet, setSheet] = useState(false);
  // Server agent: prefill the address it signs with (public, from /api/agent/info).
  useEffect(() => {
    if (services.config.agentMode !== 'server' || agent) return;
    fetch('/api/agent/info').then((r) => (r.ok ? r.json() : null)).then((d) => d?.address && setAgent(d.address)).catch(() => undefined);
  }, [services.config.agentMode, agent]);

  if (phase === 'booting') return <Loading />;
  if (!snapshot.owner) return <Navigate to="/welcome" replace />;

  const agentOk = isAddress(agent);
  const done = async () => {
    toast.say('Your agent is ready');
    if (builtIn && agent.toLowerCase() === builtIn.toLowerCase() && !view?.agentId) {
      // A real-chain agent pays its own fees: give it gas first (one more wallet prompt), then its identity.
      if (services.agentGas) await actions.fundAgent().catch(() => undefined);
      await actions.registerAgentIdentity().catch(() => undefined);
    }
    nav('/home', { replace: true });
  };

  return (
    <div className="screen has-foot">
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <IconButton icon="back" label="Back" onClick={() => (step > 1 ? setStep((step - 1) as 1 | 2) : nav('/welcome'))} />
        <Chip>Step {step} of 3</Chip>
      </div>
      <div className="pad" style={{ marginTop: 18 }}><Art name="wallet" width={104} /></div>
      <div className="pad" style={{ marginTop: 14 }}>
        <h1 className="t-title">Set up safe payouts</h1>
        <p className="t-body" style={{ marginTop: 8 }}>Three short steps. You can pause everything later.</p>
      </div>
      <div className="pad" style={{ marginTop: 26 }}>
        <Stepper steps={[
          {
            title: 'Name your business', n: 1, state: step > 1 ? 'done' : 'now', sub: step > 1 ? name : undefined,
            extra: step === 1 && <div style={{ marginTop: 12 }}><Field id="biz" label="Business name" placeholder="Your business" value={name} onChange={(e) => setName(e.target.value)} autoComplete="organization" /></div>,
          },
          {
            title: 'Choose your agent', n: 2, state: step > 2 ? 'done' : step === 2 ? 'now' : 'todo',
            sub: step === 2 ? 'The wallet your payables agent signs with. It can pay inside your limits, and nothing else.' : step > 2 ? agent : undefined,
            extra: step === 2 && (
              <div style={{ marginTop: 12 }}>
                <Field id="agent" label="Agent wallet" className="mono-in" placeholder="0x…" value={agent} onChange={(e) => setAgent(e.target.value.trim())} readOnly={demo}
                  hint={agent && !agentOk ? 'That isn’t a valid address.' : demo ? 'A built-in demo agent.' : builtIn && agent.toLowerCase() === builtIn.toLowerCase() ? 'A key this browser made for your agent. Paste another address to use an agent that runs elsewhere.' : undefined} />
              </div>
            ),
          },
          { title: 'Sign its spending limits', n: 3, state: step === 3 ? 'now' : 'todo', sub: step === 3 ? 'Per invoice, per day, an allowance and an expiry.' : undefined },
        ]} />
        {snapshot.agentAddress && step === 3 && <div style={{ marginTop: 16 }}><WalletChip label="Agent wallet" address={snapshot.agentAddress} display={short(snapshot.agentAddress, 8, 6)} /></div>}
      </div>
      <div className="foot">
        {step === 1 && <Button disabled={name.trim().length < 2} onClick={async () => { await actions.saveBusiness(name); setStep(2); }}>Continue</Button>}
        {step === 2 && <Button disabled={!agentOk} onClick={async () => { await actions.saveBusiness(name); setStep(3); }}>Continue</Button>}
        {step === 3 && <Button onClick={() => setSheet(true)}>Review and sign limits</Button>}
      </div>
      {sheet && <LimitsSheet agent={agent as Address} onClose={() => setSheet(false)} onSigned={done} />}
    </div>
  );
}
