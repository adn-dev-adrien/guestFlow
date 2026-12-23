// specs/site/payment-failure-fallback.md rule 10 — the « Demandes de règlement » section: absent when empty, one row per request, a payment link mailed (then « Renvoyer le lien »),
// a request set aside with an undo that costs no server call.
import React from 'react';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import giftVouchersApi from '../giftVouchersApi';
import PaymentRequestsSection from '../PaymentRequestsSection';
import { renderWithShell } from './giftVoucherFixtures';

vi.mock('../giftVouchersApi', () => ({ default: { paymentRequests: vi.fn(), sendRequestLink: vi.fn(), dismissRequest: vi.fn() } }));

const request = (over = {}) => ({
  id: 11, requestedAt: '2026-12-23T09:00:00.000Z', buyer: 'Paul Durand', recipient: 'Marie Durand', email: 'paul@example.test', contentLabel: 'Bon cadeau', amountCents: 15000, linkSentAt: null, canDismiss: true, ...over, // date-literal-ok: the server's value, rendered as sent
});

beforeEach(() => {
  vi.clearAllMocks();
  giftVouchersApi.dismissRequest.mockResolvedValue(null);
});

test('is absent when there is no request', async () => {
  giftVouchersApi.paymentRequests.mockResolvedValue({ data: [] });
  renderWithShell(<PaymentRequestsSection />);
  await waitFor(() => expect(giftVouchersApi.paymentRequests).toHaveBeenCalled());
  expect(screen.queryByText('Demandes de règlement')).toBeNull();
});

test('lists a request and mails the payment link, then offers to send it again', async () => {
  giftVouchersApi.paymentRequests.mockResolvedValue({ data: [request(), request({ id: 12, buyer: 'Léa', email: 'lea@example.test' })] });
  giftVouchersApi.sendRequestLink.mockResolvedValue({ data: { linkSentAt: '2026-12-23T10:00:00.000Z', canDismiss: false } }); // date-literal-ok: the server's value, rendered as sent
  renderWithShell(<PaymentRequestsSection />);
  expect(await screen.findByText('Demandes de règlement')).toBeTruthy();
  expect(screen.getByTestId('attention-count').textContent).toBe('2');
  expect(screen.getByText(/Paul Durand ·/)).toBeTruthy();
  await userEvent.click(screen.getAllByRole('button', { name: 'Envoyer un lien de paiement' })[0]);
  expect(giftVouchersApi.sendRequestLink).toHaveBeenCalledWith(11);
  expect(await screen.findByText(/Lien envoyé le/)).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Renvoyer le lien' })).toBeTruthy();
  // The link just mailed may still be paid: the request cannot be set aside for now.
  expect(screen.getAllByRole('button', { name: 'Écarter' })).toHaveLength(1);
  expect(await screen.findByText('Lien de paiement envoyé à paul@example.test')).toBeTruthy();
});

test('a refused link shows the server\'s sentence and keeps the row', async () => {
  giftVouchersApi.paymentRequests.mockResolvedValue({ data: [request()] });
  giftVouchersApi.sendRequestLink.mockRejectedValue(new Error('Le modèle de l’e-mail est désactivé.'));
  renderWithShell(<PaymentRequestsSection />);
  await userEvent.click(await screen.findByRole('button', { name: 'Envoyer un lien de paiement' }));
  expect(await screen.findByText('Le modèle de l’e-mail est désactivé.')).toBeTruthy();
  expect(screen.getByTestId('payment-request-11')).toBeTruthy();
});

test('« Écarter » hides the row at once; « Annuler » brings it back and nothing is deleted', async () => {
  giftVouchersApi.paymentRequests.mockResolvedValue({ data: [request()] });
  renderWithShell(<PaymentRequestsSection />);
  await userEvent.click(await screen.findByRole('button', { name: 'Écarter' }));
  expect(screen.queryByTestId('payment-request-11')).toBeNull();
  await userEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
  expect(await screen.findByTestId('payment-request-11')).toBeTruthy();
  expect(giftVouchersApi.dismissRequest).not.toHaveBeenCalled();
});

test('a dismissal left alone is deleted when the toast time is over', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    giftVouchersApi.paymentRequests.mockResolvedValue({ data: [request()] });
    renderWithShell(<PaymentRequestsSection />);
    await userEvent.click(await screen.findByRole('button', { name: 'Écarter' }));
    expect(giftVouchersApi.dismissRequest).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(6100); });
    expect(giftVouchersApi.dismissRequest).toHaveBeenCalledWith(11);
  } finally {
    vi.useRealTimers();
  }
});

test('a promo code covering the whole voucher issues it: the row leaves the section', async () => {
  giftVouchersApi.paymentRequests.mockResolvedValue({ data: [request()] });
  giftVouchersApi.sendRequestLink.mockResolvedValue({ data: { issued: true } });
  renderWithShell(<PaymentRequestsSection />);
  await userEvent.click(await screen.findByRole('button', { name: 'Envoyer un lien de paiement' }));
  expect(await screen.findByText('Bon émis : le code promo couvre tout le montant.')).toBeTruthy();
  expect(screen.queryByTestId('payment-request-11')).toBeNull();
});
