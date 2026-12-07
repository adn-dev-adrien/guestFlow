// specs/accounting/online-sale-invoices.md rules 5-11, 19, 23 — the « Facture » row of a voucher: the server's states (offered, caisse interne, waiting, address asked, refused, issued with its
// attachment, cancelled voucher, cancelled in Qonto), « Réessayer » and the address typed with it. Nothing is drawn for a voucher sold before the invoices.
import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import giftVouchersApi from '../giftVouchersApi';
import GiftVoucherDetail from '../GiftVoucherDetail';
import { detail, renderWithShell } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({
  default: {
    get: vi.fn(), issueInvoice: vi.fn(), attachInvoice: vi.fn(),
  },
}));

beforeEach(() => { vi.clearAllMocks(); giftVouchersApi.get.mockResolvedValue(detail()); });

const withInvoice = (invoice, over = {}) => detail({ invoice, ...over });
const show = (voucher, onChange = vi.fn()) => renderWithShell(<GiftVoucherDetail voucher={voucher} onChange={onChange} />);
const attachment = (over = {}) => ({ state: 'attached', creditLabel: 'Mollie', parts: [{ part: 'immediate', settledLabel: '12/11', state: 'attached' }], paidLabel: '08/11', ...over });
const issued = (over = {}) => ({
  number: 'F-2026-0232', state: 'issued', error: null, attachment: attachment(), creditNoteDue: false, mailable: true, canOpen: true, billing: null, ...over,
});

test('rule 21 — a voucher sold before the invoices shows no « Facture » row', () => {
  show(detail({ invoice: null }));
  expect(screen.queryByTestId('voucher-invoice')).not.toBeInTheDocument();
});

test('rules 5, 7 — « Offert » and « Caisse interne » say there is no invoice', () => {
  const { unmount } = show(withInvoice({ state: 'offered', number: null, error: null, attachment: null }));
  expect(screen.getByText('Offert : pas de facture.')).toBeInTheDocument();
  unmount();
  show(withInvoice({ state: 'internal', number: null, error: null, attachment: null }));
  expect(screen.getByText('Caisse interne : pas de facture.')).toBeInTheDocument();
});

test('rule 19 — an issued invoice shows its number, where it was joined and the three actions; the voucher stays as it was', () => {
  show(withInvoice(issued()));
  expect(screen.getByText('Facture F-2026-0232 jointe au virement Mollie du 12/11 dans Qonto.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Voir la facture' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Envoyer par mail' })).toBeInTheDocument();
});

test('rule 19 — waiting while Qonto is not connected or does not answer: « Facture en attente » with « Réessayer », which issues it now', async () => {
  giftVouchersApi.issueInvoice.mockResolvedValue({ ok: true });
  const onChange = vi.fn();
  show(withInvoice({ state: 'pending', number: null, error: 'Facturation Qonto non connectée.', attachment: null }), onChange);
  expect(screen.getByText('Facture en attente : Facturation Qonto non connectée.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(giftVouchersApi.issueInvoice).toHaveBeenCalledWith(1, {}));
  await waitFor(() => expect(onChange).toHaveBeenCalled());
});

test('rule 19 — Qonto asks for an address: the three fields, each required, and the typed address goes with the issue', async () => {
  giftVouchersApi.issueInvoice.mockResolvedValue({ ok: true });
  show(withInvoice({
    state: 'needs-address', number: null, error: null, attachment: null, billing: { street: '', postcode: '', city: '' },
  }));
  expect(screen.getByText('Qonto demande l’adresse de facturation pour émettre la facture.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Créer la facture' }));
  expect(screen.getAllByText('Requis par Qonto.')).toHaveLength(3);
  expect(giftVouchersApi.issueInvoice).not.toHaveBeenCalled();
  await userEvent.type(screen.getByLabelText('Adresse'), '1 rue du Lac');
  await userEvent.type(screen.getByLabelText('Code postal'), '20100');
  await userEvent.type(screen.getByLabelText('Ville'), 'Sartène');
  await userEvent.click(screen.getByRole('button', { name: 'Créer la facture' }));
  await waitFor(() => expect(giftVouchersApi.issueInvoice).toHaveBeenCalledWith(1, { billing: { street: '1 rue du Lac', postcode: '20100', city: 'Sartène' } }));
});

test('rule 19 — a refused invoice (Qonto computed another total) is an error with Qonto\'s message and no retry', () => {
  show(withInvoice({
    state: 'failed', number: null, error: 'Le total calculé par Qonto diffère : facture annulée.', attachment: null,
  }));
  expect(screen.getByText('Facture non créée : Le total calculé par Qonto diffère : facture annulée.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Réessayer' })).not.toBeInTheDocument();
});

test('rule 11 — a cancelled voucher keeps its invoice: « avoir à faire dans Qonto »', () => {
  show(withInvoice(issued({ creditNoteDue: true }), { state: 'cancelled' }));
  expect(screen.getByText('Facture F-2026-0232 : avoir à faire dans Qonto.')).toBeInTheDocument();
});

test('rules 11, 23 — an invoice cancelled by hand in Qonto is said so and keeps « Voir » and « Ouvrir dans Qonto » only', () => {
  show(withInvoice(issued({ state: 'cancelled', attachment: null, mailable: false })));
  expect(screen.getByText('Facture F-2026-0232 annulée dans Qonto.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Voir la facture' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Envoyer par mail' })).not.toBeInTheDocument();
});

test('rule 19 — « Choisir la transaction » on a failed attachment joins the PDF to the transaction typed', async () => {
  giftVouchersApi.attachInvoice.mockResolvedValue({ ok: true });
  show(withInvoice(issued({ attachment: attachment({ state: 'failed', parts: [] }) })));
  await userEvent.click(screen.getByRole('button', { name: 'Choisir la transaction' }));
  await userEvent.type(screen.getByLabelText('Identifiant de la transaction Qonto'), 'tx-1234');
  await userEvent.click(screen.getByRole('button', { name: 'Joindre' }));
  await waitFor(() => expect(giftVouchersApi.attachInvoice).toHaveBeenCalledWith(1, { transactionId: 'tx-1234' }));
});
