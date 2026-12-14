import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toInvoiceRef } from './domain/invoice';
import { mount } from './test/harness';

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const ready = (text: string | RegExp) => screen.findByText(text, {}, { timeout: 4000 });

describe('onboarding', () => {
  it('walks a new business from welcome to a working home', async () => {
    const u = userEvent.setup();
    const { services } = await mount('fresh', '/welcome');
    await ready(/get paid in stablecoins/i);
    await u.click(screen.getByRole('button', { name: 'Create account' }));
    await u.click(await screen.findByRole('button', { name: /connect demo wallet/i }));
    await u.type(await screen.findByLabelText('Business name'), 'Acme Ltd');
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByLabelText('Agent wallet')).toHaveValue(services.agent!.account()!);
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    await u.click(await screen.findByRole('button', { name: /review and sign limits/i }));
    expect(await screen.findByLabelText('Max per invoice')).toHaveValue('500'); // from config defaults
    await u.click(screen.getByRole('button', { name: 'Sign limits' }));
    await ready('Acme Ltd');
    const owner = (await services.repo.load()).owner!;
    expect(await services.chain.intentOf(owner)).toMatchObject({ maxPerInvoice: 500_000_000n, maxPerDay: 2_000_000_000n });
    expect(await services.chain.allowanceOf(owner)).toBe(14_000_000_000n); // perDay × allowanceDays
  });

  it('refuses limits that make no sense, with a reason', async () => {
    const u = userEvent.setup();
    await mount('fresh', '/welcome');
    await u.click(await screen.findByRole('button', { name: 'Create account' }));
    await u.click(await screen.findByRole('button', { name: /connect demo wallet/i }));
    await u.type(await screen.findByLabelText('Business name'), 'Acme');
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    await u.click(await screen.findByRole('button', { name: /review and sign limits/i }));
    const perDay = await screen.findByLabelText('Max per day');
    await u.clear(perDay); await u.type(perDay, '100');
    expect(await screen.findByRole('alert')).toHaveTextContent(/daily limit must be at least/i);
    expect(screen.getByRole('button', { name: 'Sign limits' })).toBeDisabled();
  });

  it('lets config change the defaults it prefills', async () => {
    const u = userEvent.setup();
    await mount('fresh', '/welcome', { env: { VITE_DEFAULT_LIMIT_PER_INVOICE: '75', VITE_DEFAULT_LIMIT_PER_DAY: '300' } });
    await u.click(await screen.findByRole('button', { name: 'Create account' }));
    await u.click(await screen.findByRole('button', { name: /connect demo wallet/i }));
    await u.type(await screen.findByLabelText('Business name'), 'Acme');
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    await u.click(await screen.findByRole('button', { name: /review and sign limits/i }));
    expect(await screen.findByLabelText('Max per invoice')).toHaveValue('75');
    expect(screen.getByLabelText('Max per day')).toHaveValue('300');
  });
});

describe('a look-alike wallet', () => {
  it('is shown as a diff, and paying the wallet on file reaches the REGISTERED wallet, never the one asked for', async () => {
    const u = userEvent.setup();
    const { services } = await mount('onboarded', '/invoices');
    await u.click(await screen.findByRole('link', { name: /northline/i }));
    expect(await screen.findByRole('heading', { name: /looks the same/i })).toBeInTheDocument();
    expect(screen.getByText('Invoice')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: /pay the wallet on file instead/i }));
    const dialog = await screen.findByRole('dialog');
    await u.click(within(dialog).getByRole('button', { name: 'Pay now' }));
    await screen.findByRole('button', { name: 'View receipt' }, { timeout: 4000 });
    expect(screen.getByText('Sent')).toBeInTheDocument();

    const snap = await services.repo.load();
    const inv = snap.invoices.find((i) => i.payeeName.startsWith('Northline') && i.paid?.by === 'owner' && i.claimedWallet)!;
    const reg = (await services.chain.payee(inv.payee!)).payoutWallet!;
    expect(inv.claimedWallet).not.toBe(reg);
    expect(inv.paid!.wallet).toBe(reg);
    const r = await services.chain.receipt(inv.paid!.txHash);
    expect(r?.wallet).toBe(reg);
    expect(await services.chain.balanceOf(inv.claimedWallet!)).toBe(0n);
  });

  it('confirming Pay now from a held invoice reaches Sent, and Done lands on home', async () => {
    const u = userEvent.setup();
    await mount('onboarded', '/invoices');
    await u.click(await screen.findByRole('link', { name: /northline/i }));
    await u.click(await screen.findByRole('button', { name: /pay the wallet on file instead/i }));
    const dialog = await screen.findByRole('dialog');
    await u.click(within(dialog).getByRole('button', { name: 'Pay now' }));
    await screen.findByRole('button', { name: 'View receipt' }, { timeout: 4000 });
    expect(screen.getByText('Sent')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Done' })).not.toBeInTheDocument(), { timeout: 4000 });
    expect(screen.queryByText('Sent')).not.toBeInTheDocument();
  });
});

describe('the agent', () => {
  it('pays a routine invoice on its own once the payee is registered', async () => {
    const { services, api } = await mount('quiet', '/home');
    await ready(/nothing needs you/i);
    const snap = await services.repo.load();
    const ama = snap.invoices.find((i) => i.paid && i.payeeName.startsWith('Ama'))!;
    // A new invoice to a payee we have paid before, with no wallet written on it.
    const { invoice } = await api.current!.actions.requestInvoice({ payeeName: ama.payeeName, payee: ama.payee, amount: 120_000_000n, memo: 'Extra edit', dueAt: Date.now() + 86_400_000 });
    await waitFor(async () => expect(await services.chain.isPaid(snap.owner!, toInvoiceRef(invoice.id))).toBe(true), { timeout: 4000 });
    const after = (await services.repo.load()).invoices.find((i) => i.id === invoice.id)!;
    expect(after).toMatchObject({ status: 'paid', paid: { by: 'agent' } });
  });

  it('holds an invoice over the per-invoice limit instead of paying it', async () => {
    const { services, api } = await mount('quiet', '/home');
    await ready(/nothing needs you/i);
    const snap = await services.repo.load();
    const ama = snap.invoices.find((i) => i.paid && i.payeeName.startsWith('Ama'))!;
    const { invoice } = await api.current!.actions.requestInvoice({ payeeName: ama.payeeName, payee: ama.payee, amount: 2_100_000_000n, memo: 'Big', dueAt: Date.now() + 86_400_000 });
    await waitFor(async () => expect((await services.repo.load()).invoices.find((i) => i.id === invoice.id)!.hold?.reason).toBe('over-limit'), { timeout: 4000 });
    expect(await services.chain.isPaid(snap.owner!, toInvoiceRef(invoice.id))).toBe(false);
  });

  it('holds everything when paused, and the review says why', async () => {
    const u = userEvent.setup();
    await mount('attention', '/invoices');
    await u.click(await screen.findByRole('link', { name: /kwame/i }));
    expect(await screen.findByRole('heading', { name: /your agent isn’t paying/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /resume payments/i })).toBeInTheDocument();
  });

  it('resuming from the review lets the agent carry on', async () => {
    const u = userEvent.setup();
    const { services } = await mount('attention', '/invoices');
    await u.click(await screen.findByRole('link', { name: /kwame/i }));
    await u.click(await screen.findByRole('button', { name: /resume payments/i }));
    const owner = (await services.repo.load()).owner!;
    await waitFor(async () => expect(await services.chain.isPaused(owner)).toBe(false), { timeout: 4000 });
  });
});

describe('states', () => {
  it('shows an honest empty state for a business with no invoices', async () => {
    await mount('fresh', '/invoices', {
      prepare: async (svc) => {
        const owner = await svc.chain.connect();
        await svc.chain.setIntent({ agent: svc.agent!.account()!, maxPerInvoice: 1n, maxPerDay: 1n, expiry: Date.now() + 1e9 });
        await svc.repo.save({ version: 2, owner, businessName: 'Acme', agentAddress: svc.agent!.account(), invoices: [] });
      },
    });
    expect(await screen.findByRole('heading', { name: /no invoices yet/i })).toBeInTheDocument();
  });

  it('home surfaces what needs attention before any invoice', async () => {
    await mount('attention', '/home');
    await ready(/payments are paused/i);
    expect(screen.getByText(/limits expire soon/i)).toBeInTheDocument();
    expect(screen.getByText(/spending allowance is low/i)).toBeInTheDocument();
  });

  it('a link that cannot be read says so', async () => {
    await mount('onboarded', '/pay/NOPE?d=garbage');
    await ready(/invoice link isn’t valid/i);
  });

  it('a receipt for something that is not a payment says so', async () => {
    await mount('onboarded', '/receipt/0x' + '0'.repeat(64));
    await ready(/no receipt for this payment/i);
  });
});
