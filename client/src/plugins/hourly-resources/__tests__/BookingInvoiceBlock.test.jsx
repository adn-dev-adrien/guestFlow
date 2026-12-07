// specs/resources/resource-booking-pricing-and-invoicing.md rules 2, 13, 17-19 — the invoice block renders the server's states.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import DialogProvider from '../../../components/DialogProvider';
import BookingInvoiceBlock from '../BookingInvoiceBlock';

vi.mock('../../../hooks/usePostalCodeCities', () => ({ default: () => [] }));

const base = { qontoReady: true, offered: true, checked: true, onCheck: () => {}, billing: { street: '', postcode: '', city: '' }, onBilling: () => {}, cardDay: '09/11' };
const invoiced = (state, hasCard = true) => ({
  id: 1, payment: { hasCard, onTheBooks: true }, invoice: { number: 'F-2026-0142', cancelled: false, attachment: { state } },
});

test('rule 2 — Qonto not connected: the payment still goes, the invoice later', () => {
  render(<BookingInvoiceBlock {...base} qontoReady={false} />);
  expect(screen.getByText(/Facturation Qonto non connectée/)).toBeInTheDocument();
});

test('rule 13 — a caisse-interne payment offers no invoice', () => {
  render(<BookingInvoiceBlock {...base} internalCash />);
  expect(screen.getByText(/Caisse interne : hors comptabilité, pas de facture/)).toBeInTheDocument();
  expect(screen.queryByText('Créer la facture dans Qonto')).toBeNull();
});

test('rule 13 — a payment on the books offers « Créer la facture dans Qonto » with the optional address', () => {
  render(<BookingInvoiceBlock {...base} />);
  expect(screen.getByText('Créer la facture dans Qonto')).toBeInTheDocument();
  expect(screen.getByText('Adresse de facturation · facultative')).toBeInTheDocument();
});

test('rules 17-19 — pending, attached and failed attachments each say what they are', () => {
  const { rerender } = render(<DialogProvider><BookingInvoiceBlock {...base} booking={invoiced('pending')} /></DialogProvider>);
  expect(screen.getByText(/En attente du lot CB du 09\/11/)).toBeInTheDocument();
  rerender(<DialogProvider><BookingInvoiceBlock {...base} booking={invoiced('attached')} /></DialogProvider>);
  expect(screen.getByText(/pièce jointe au lot CB du 09\/11/)).toBeInTheDocument();
  rerender(<DialogProvider><BookingInvoiceBlock {...base} booking={invoiced('failed')} /></DialogProvider>);
  expect(screen.getByRole('button', { name: 'Choisir la transaction' })).toBeInTheDocument();
  rerender(<DialogProvider><BookingInvoiceBlock {...base} booking={invoiced(null, false)} /></DialogProvider>);
  expect(screen.getByText('Facture F-2026-0142 créée dans Qonto.')).toBeInTheDocument();
  expect(screen.getByText(/Seule la note reste modifiable/)).toBeInTheDocument();
});

// specs/accounting/online-sale-invoices.md rules 2, 23 — the invoice owed at payment (`booking.invoiceAuto`) and the cancelled invoice.
const owed = (invoiceAuto) => ({ id: 1, payment: { hasCard: true, onTheBooks: true }, invoice: null, invoiceAuto });

test('rule 2 — « Facture en attente » with « Réessayer » while Qonto is tried again', () => {
  const onIssue = vi.fn();
  render(<DialogProvider><BookingInvoiceBlock {...base} offered={false} booking={owed({ state: 'pending', error: 'Qonto n’a pas répondu.' })} onIssue={onIssue} /></DialogProvider>);
  expect(screen.getByText(/Facture en attente : Qonto n’a pas répondu\./)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  expect(onIssue).toHaveBeenCalledTimes(1);
});

test('rule 2 — Qonto asking for the address: the address fields and « Créer la facture »', () => {
  const onIssue = vi.fn();
  render(<DialogProvider><BookingInvoiceBlock {...base} offered={false} booking={owed({ state: 'needs-address', error: null })} onIssue={onIssue} /></DialogProvider>);
  expect(screen.getByText(/Qonto demande l’adresse de facturation/)).toBeInTheDocument();
  expect(screen.getByLabelText(/Code postal/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Créer la facture' }));
  expect(onIssue).toHaveBeenCalledTimes(1);
});

test('rule 2 — a refusal Qonto will repeat is shown with its own message, not retried by the screen', () => {
  render(<DialogProvider><BookingInvoiceBlock {...base} offered={false} booking={owed({ state: 'failed', error: 'Qonto a refusé la facture : SIRET invalide.' })} onIssue={() => {}} /></DialogProvider>);
  expect(screen.getByText('Facture non créée : Qonto a refusé la facture : SIRET invalide.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull();
});

test('rule 2 — Qonto not connected: the plain message, whatever is owed', () => {
  render(<DialogProvider><BookingInvoiceBlock {...base} qontoReady={false} offered={false} booking={owed({ state: 'pending', error: 'Facturation Qonto non connectée.' })} /></DialogProvider>);
  expect(screen.getByText(/Facturation Qonto non connectée/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Réessayer' })).toBeNull();
});

test('rule 23 — a cancelled invoice keeps « Voir la facture » and « Ouvrir dans Qonto », never « Envoyer par mail »', () => {
  const booking = { id: 4, payment: { hasCard: true, onTheBooks: true }, invoice: { number: 'F-2026-0150', cancelled: true, attachment: { state: null } }, invoiceAuto: null };
  render(<DialogProvider><BookingInvoiceBlock {...base} booking={booking} /></DialogProvider>);
  expect(screen.getByText(/Facture F-2026-0150 annulée dans Qonto/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Voir la facture' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /Ouvrir dans Qonto/ })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Envoyer par mail' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Créer la facture' })).toBeInTheDocument();
});
