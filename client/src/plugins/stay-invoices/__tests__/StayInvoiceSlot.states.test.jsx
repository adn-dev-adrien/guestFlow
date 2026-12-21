// specs/accounting/stay-invoices.md rule 15 — every state of the invoice under a paid row of a direct stay's ledger, as the server says it, and the two retries.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DialogProvider from '../../../components/DialogProvider';
import StayInvoiceSlot from '../StayInvoiceSlot';
import { pluginsApi } from '../../../services/pluginsApi';

const base = {
  number: 'F-2026-041', kind: 'final', kindLabel: 'Facture de solde', state: 'issued', error: null, creditNoteDue: false, mailable: true, canOpen: true, path: '/stay-invoices/10/installment-3',
};
const show = (invoice) => render(<DialogProvider><StayInvoiceSlot row={{ key: 'installment-3', invoice }} /></DialogProvider>);

afterEach(() => vi.restoreAllMocks());

test('a transfer reconciled: « Facture de solde F-… jointe au virement du 14/12 dans Qonto. » and the three actions', () => {
  show({ ...base, attachment: { state: 'attached', creditLabel: '', transfer: true, parts: [{ part: 'immediate', settledLabel: '14/12', state: 'attached' }] } });
  expect(screen.getByText('Facture de solde F-2026-041 jointe au virement du 14/12 dans Qonto.')).toBeInTheDocument();
  ['Voir la facture', 'Ouvrir dans Qonto', 'Envoyer par e-mail'].forEach((name) => expect(screen.getByRole('button', { name })).toBeInTheDocument());
});

test('a transfer not reconciled yet: it will be joined as soon as it is, with no « Réessayer »', () => {
  show({ ...base, kindLabel: 'Facture d’acompte', attachment: { state: 'pending', creditLabel: '', transfer: true, parts: [] } });
  expect(screen.getByText('Facture d’acompte F-2026-041 créée dans Qonto. Elle sera jointe au virement dès son rapprochement.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull();
});

test('cash or cheque: the invoice is created in Qonto, nothing is joined', () => {
  show({ ...base, attachment: { state: null, creditLabel: null, parts: [] } });
  expect(screen.getByText('Facture de solde F-2026-041 créée dans Qonto.')).toBeInTheDocument();
});

test('a refunded stay says the credit note is the operator’s, in Qonto', () => {
  show({ ...base, attachment: { state: null, creditLabel: null, parts: [] }, creditNoteDue: true });
  expect(screen.getByText('Remboursé : avoir à faire dans Qonto.')).toBeInTheDocument();
});

test('« Facture en attente » retries the issue and shows the invoice the server answers', async () => {
  const request = vi.spyOn(pluginsApi, 'pluginRequest').mockResolvedValue({ ok: true, invoice: { ...base, attachment: { state: null, creditLabel: null, parts: [] } } });
  show({ ...base, state: 'pending', number: null, attachment: null, error: 'Facturation Qonto non connectée.' });
  expect(screen.getByText(/Facture en attente\. Facturation Qonto non connectée\./)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(request).toHaveBeenCalledWith('/stay-invoices/10/installment-3/issue', { method: 'POST' }));
  await waitFor(() => expect(screen.getByText('Facture de solde F-2026-041 créée dans Qonto.')).toBeInTheDocument());
});

test('« Facture non créée : <message> » offers « Créer la facture »; a cancelled invoice says so', () => {
  const { unmount } = show({ ...base, state: 'failed', attachment: null, error: 'Qonto a refusé la facture.' });
  expect(screen.getByText('Facture non créée : Qonto a refusé la facture.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Créer la facture' })).toBeInTheDocument();
  unmount();
  show({ ...base, state: 'cancelled', attachment: null });
  expect(screen.getByText('Facture annulée.')).toBeInTheDocument();
});
