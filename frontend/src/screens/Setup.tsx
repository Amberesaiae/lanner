import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Art, Button, Chip, Field, IconButton, Stepper } from '../ui/primitives';
import { WalletChip } from '../ui/wallet';
import { LimitsSheet } from './LimitsSheet';
import { useStore } from '../state/store';
import { useTask } from '../lib/hooks';
import { useToast } from '../ui/shell';
import { EXPLORER } from '../lib/chain';
import { short } from '../lib/format';

export function Setup() {
  const { state, registerAgent, finishOnboarding } = useStore();
  const nav = useNavigate();
  const toast = useToast();
  const [name, setName] = useState(state.business.name === 'Kofi & Co.' ? '' : state.business.name);
  const [step, setStep] = useState<1 | 2 | 3>(state.agent.agentId ? 3 : 1);
  const [tx, setTx] = useState<string | null>(null);
  const [limits, setLimits] = useState(false);
  const { busy, error, run } = useTask();

  const createAgent = async () => {
    const r = await run(registerAgent);
    if (r.ok) {
      setTx(r.value.txHash);
      setStep(3);
    }
  };

  const done = () => {
    finishOnboarding(name.trim() || state.business.name);
    toast('Your agent is ready');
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
        <Stepper
          steps={[
            {
              title: 'Name your business',
              state: step > 1 ? 'done' : 'now',
              n: 1,
              sub: step > 1 ? name.trim() || state.business.name : undefined,
              extra: step === 1 && (
                <div style={{ marginTop: 12 }}>
                  <Field id="biz" label="Business name" placeholder="Kofi & Co." value={name} onChange={(e) => setName(e.target.value)} autoComplete="organization" />
                </div>
              ),
            },
            {
              title: 'Give your agent an ID',
              state: step > 2 ? 'done' : step === 2 ? 'now' : 'todo',
              n: 2,
              sub: step === 2 ? 'One transaction. Unlocks auto-pay for routine invoices.' : step > 2 && tx ? <>Confirmed · <a href={EXPLORER + tx} target="_blank" rel="noreferrer" className="mono">{short(tx)}</a></> : undefined,
              extra: step === 2 && <div style={{ marginTop: 12 }}><WalletChip tone="unsigned" label="Agent wallet" address="Created when you confirm" icon="wallet" /></div>,
            },
            { title: 'Sign its spending limits', state: step === 3 ? 'now' : 'todo', n: 3, sub: step === 3 ? 'Per invoice, per day, and an expiry.' : undefined },
          ]}
        />
        {state.agent.wallet && step === 3 && <div style={{ marginTop: 16 }}><WalletChip label={`Agent wallet · ERC-8004 #${state.agent.agentId}`} address={state.agent.wallet} /></div>}
        {error && <p className="t-body" role="alert" style={{ color: 'var(--amber-ink)', marginTop: 12 }}>{error}</p>}
      </div>
      <div className="foot">
        {step === 1 && <Button disabled={name.trim().length < 2} onClick={() => setStep(2)}>Continue</Button>}
        {step === 2 && <Button loading={busy} onClick={createAgent}>Create agent ID</Button>}
        {step === 3 && <Button onClick={() => setLimits(true)}>Review and sign limits</Button>}
      </div>
      {limits && <LimitsSheet onClose={() => setLimits(false)} onSigned={done} />}
    </div>
  );
}
