// specs/accounting/online-sale-invoices.md rules 18, 23 — every state of the stored invoice block, as the server says it: waiting for the virement, joined to the first credit, joined to
// both, failed after 10 days, a card batch, no attachment; the three actions below the line.
import React from 'react';
import { render, screen } from '@testing-library/react';
import DialogProvider from '../DialogProvider';
import InvoiceAttachmentBlock from '../InvoiceAttachmentBlock';

const show = (props) => render(<DialogProvider><InvoiceAttachmentBlock number="F-2026-0231" cardDay="12/12" {...props} /></DialogProvider>);
const online = (state, parts = [], over = {}) => ({ state, creditLabel: 'Mollie', parts, error: null, ...over });

test('rule 18 — waiting for the virement is normal: an info line that says so, with no « Réessayer »', () => {
  show({ attachment: online('pending') });
  expect(screen.getByText('Facture F-2026-0231 créée dans Qonto. Elle sera jointe au virement « Mollie » dès son arrivée.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Choisir la transaction' })).toBeNull();
});

test('rule 18 — joined to the first credit: the provider\'s name and the day come from the server', () => {
  show({ attachment: online('attached', [{ part: 'immediate', settledLabel: '12/11', state: 'attached' }]) });
  expect(screen.getByText('Facture F-2026-0231 jointe au virement Mollie du 12/11 dans Qonto.')).toBeInTheDocument();
});

test('rule 18 — after the release, the same invoice is joined to the second credit, named as the 20 % reserve', () => {
  show({ attachment: online('attached', [{ part: 'immediate', settledLabel: '12/11', state: 'attached' }, { part: 'release', settledLabel: '10/02', state: 'attached', reservePercentLabel: '20 %' }]) });
  expect(screen.getByText('Facture F-2026-0231 jointe au virement Mollie du 12/11 et à celui du 10/02 (retenue de 20 %) dans Qonto.')).toBeInTheDocument();
});

test('rule 29 — the reserve share printed is the one the server sends (15 %, 12,5 %), and nothing is invented when it sends none', () => {
  const parts = (label) => [{ part: 'immediate', settledLabel: '12/11', state: 'attached' }, { part: 'release', settledLabel: '10/02', state: 'attached', reservePercentLabel: label }];
  const { unmount } = show({ attachment: online('attached', parts('15 %')) });
  expect(screen.getByText('Facture F-2026-0231 jointe au virement Mollie du 12/11 et à celui du 10/02 (retenue de 15 %) dans Qonto.')).toBeInTheDocument();
  unmount();
  const second = show({ attachment: online('attached', parts('12,5 %')) });
  expect(screen.getByText(/\(retenue de 12,5 %\)/)).toBeInTheDocument();
  second.unmount();
  show({ attachment: online('attached', parts(null)) });
  expect(screen.getByText('Facture F-2026-0231 jointe au virement Mollie du 12/11 et à celui du 10/02 dans Qonto.')).toBeInTheDocument();
});

test('rule 18 — failed after 10 days: « Réessayer » and « Choisir la transaction », the transaction typed is sent', async () => {
  const pick = vi.fn();
  const { default: userEvent } = await import('@testing-library/user-event');
  show({ attachment: online('failed'), onPickTransaction: pick });
  expect(screen.getByText('Facture F-2026-0231 · pièce non rattachée : aucun virement trouvé en 10 jours.')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Réessayer' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Choisir la transaction' }));
  await userEvent.type(screen.getByLabelText('Identifiant de la transaction Qonto'), 'abc-123');
  await userEvent.click(screen.getByRole('button', { name: 'Joindre' }));
  expect(pick).toHaveBeenCalledWith('abc-123');
});

test('rule 18 — a transaction chosen by hand is named as such', () => {
  show({ attachment: online('attached', [{ part: 'manual', settledLabel: null, state: 'attached' }]) });
  expect(screen.getByText('Facture F-2026-0231 jointe à la transaction choisie dans Qonto.')).toBeInTheDocument();
});

test('rule 12 — a card taken at the desk keeps the card batch wording; cash, cheque and transfer say only that the invoice exists', () => {
  const { rerender } = show({ attachment: { state: 'attached', creditLabel: null, parts: [] }, batch: true });
  expect(screen.getByText('Facture F-2026-0231, pièce jointe au lot CB du 12/12 dans Qonto.')).toBeInTheDocument();
  rerender(<DialogProvider><InvoiceAttachmentBlock number="F-2026-0231" cardDay="12/12" attachment={{ state: 'failed', creditLabel: null, parts: [] }} batch /></DialogProvider>);
  expect(screen.getByText('Facture F-2026-0231 · pièce non rattachée : aucun lot CB du 12/12 trouvé en 7 jours.')).toBeInTheDocument();
  rerender(<DialogProvider><InvoiceAttachmentBlock number="F-2026-0231" attachment={{ state: null, creditLabel: null, parts: [] }} /></DialogProvider>);
  expect(screen.getByText('Facture F-2026-0231 créée dans Qonto.')).toBeInTheDocument();
});

test('rule 23 — the three actions sit under the line when the invoice has endpoints; « Envoyer par e-mail » goes for a cancelled invoice', () => {
  const { rerender } = show({ attachment: online('pending'), invoicePath: '/gift-vouchers/3/invoice' });
  expect(screen.getByRole('button', { name: 'Voir la facture' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Ouvrir dans Qonto/ })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Envoyer par e-mail' })).toBeInTheDocument();
  rerender(<DialogProvider><InvoiceAttachmentBlock number="F-2026-0231" attachment={null} invoicePath="/gift-vouchers/3/invoice" mailable={false} /></DialogProvider>);
  expect(screen.queryByRole('button', { name: 'Envoyer par e-mail' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Voir la facture' })).toBeInTheDocument();
});
