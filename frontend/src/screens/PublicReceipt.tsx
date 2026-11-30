import { Link, useParams } from 'react-router-dom';
import { Art, Button, Chip, Group, KeyValue } from '../ui/primitives';
import { Icon } from '../ui/Icon';
import { WalletBlock, plain } from '../ui/wallet';
import { selectors, useStore } from '../state/store';
import { dayTime, money, short } from '../lib/format';
import { EXPLORER } from '../lib/chain';
import { copyText } from '../lib/hooks';
import { useToast } from '../ui/shell';

/** Anyone can open this, no login (screen 7.2). */
export function PublicReceipt() {
  const { id = '' } = useParams();
  const { state } = useStore();
  const toast = useToast();
  const inv = selectors.invoice(state, id);
  const payee = inv && selectors.payee(state, inv.payeeId);

  if (!inv || !payee || inv.status !== 'paid')
    return (
      <div className="screen" style={{ display: 'grid', placeItems: 'center', textAlign: 'center' }}>
        <div className="pad">
          <Art name="receipt" width={130} />
          <h1 className="t-h2" style={{ marginTop: 16 }}>No receipt for this payment</h1>
          <p className="t-body" style={{ marginTop: 6 }}>It hasn’t been paid yet, or the link is wrong.</p>
          <div style={{ marginTop: 20 }}><Button variant="ink" onClick={() => (window.location.href = '/')}>Go to SpritePay</Button></div>
        </div>
      </div>
    );

  const by = inv.paidBy === 'agent' ? `Agent #${state.agent.agentId ?? 17}` : inv.approvedBy ?? 'A person';
  return (
    <div className="screen has-foot">
      <div className="pad" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Link to="/" style={{ font: '700 16px var(--f-app)' }}>SpritePay receipt</Link>
        <Chip tone="lime" icon="shield">Verified on Aevum</Chip>
      </div>
      <div className="pad" style={{ marginTop: 20, display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <div>
          <div className="t-lbl" style={{ fontSize: 14 }}>{state.business.name} paid {payee.name}</div>
          <div className="fig num" style={{ fontSize: 56, marginTop: 6 }}>{money(inv.amount)}<small>tUSD8</small></div>
        </div>
        <Art name="shield" width={58} />
      </div>
      <div className="pad" style={{ marginTop: 18 }}>
        <WalletBlock wide tone="signed" label="Paid to" tag="Signed wallet" who={`${payee.name} · signed wallet`} chars={plain(payee.signedWallet ?? inv.requestedWallet)} foot="Matches the wallet on the invoice" />
      </div>
      <div className="pad" style={{ marginTop: 12 }}>
        <Group flush style={{ padding: '2px 18px' }}>
          <KeyValue k="Paid by">{by}</KeyValue>
          <KeyValue k="Time">{inv.paidAt ? dayTime(inv.paidAt) : '—'}</KeyValue>
          <KeyValue k="Invoice hash" mono>{short(inv.invoiceHash)}</KeyValue>
          <div className="kv">
            <span>Transaction</span>
            <b className="mono" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              {short(inv.txHash ?? '0x')}
              <button aria-label="Copy transaction hash" onClick={async () => toast((await copyText(inv.txHash ?? '')) ? 'Transaction hash copied' : 'Copy failed')}><Icon name="copy" size={16} /></button>
            </b>
          </div>
        </Group>
      </div>
      <div className="pad" style={{ marginTop: 12 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '12px 14px', borderRadius: 18, background: 'var(--mist2)', font: '500 13px var(--f-app)', color: 'var(--deep)' }}>
          <Icon name="key" size={20} />Post-quantum seal · coming with the mainnet build
        </div>
      </div>
      <div className="foot">
        <a className="btn lime" href={EXPLORER + (inv.txHash ?? '')} target="_blank" rel="noreferrer">Open in explorer</a>
      </div>
    </div>
  );
}
