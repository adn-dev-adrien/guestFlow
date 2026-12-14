// « Envoyer un lien de paiement » in the stay arrival SAS — specs/resources/outside-booking-fiche-page.md rule 34 (amends specs/sas/collect-stay-payment-at-check-in.md and
// specs/sas/sas-recap-payment-buttons.md): the click mints the link without any e-mail; « Envoyer par e-mail » is the only thing that mails; the button waits while the SAS holds
// a change of the stay amount.
import { screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import { paymentsApi } from '../../../services/paymentsApi';
import { reservationsApi } from '../../../services/reservationsApi';
import { sasPayload, stayDue, renderDialog, clickBtn, stayPageReady } from './sasFixtures';
import { previewLikeTheServer } from './sasPreviewFake';

const api = { ...paymentsApi, ...reservationsApi };

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../services/paymentsApi', () => ({ paymentsApi: { createStayPaymentLink: vi.fn(), sendPaymentRequestOfType: vi.fn() } }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    commitArrivalSas: vi.fn().mockResolvedValue({ ok: true, complementAmount: 85 }),
    commitDepartureSas: vi.fn().mockResolvedValue({ ok: true }),
    getReservationWeatherAlerts: vi.fn().mockResolvedValue({ configured: false, resolved: false, department: null, alerts: [] }),
  },
}));

const LINK = { id: 9, type: 'balance', amountCents: 48000, url: 'https://pay.example/abc', status: 'open', expiresAt: '2099-01-02T10:00:00.000Z', reused: false };

beforeEach(() => {
  vi.clearAllMocks();
  api.previewArrivalSas.mockImplementation(previewLikeTheServer(api));
  api.createStayPaymentLink.mockResolvedValue(LINK);
  api.sendPaymentRequestOfType.mockResolvedValue({ sent: true, recipientEmail: 'claire@example.fr' });
});

const open = async (stayPayment = stayDue(), reservation = {}) => {
  api.getReservationSas.mockResolvedValue(sasPayload({ cleaning: { included: true, price: 80 }, reservation: { cautionAmount: 0, email: 'claire@example.fr', ...reservation }, stayPayment }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await stayPageReady();
};

test('rule 34 — « Envoyer un lien de paiement » mints the stay link and sends no e-mail; « Envoyer par e-mail » is the only thing that mails', async () => {
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Envoyer un lien de paiement' }));
  expect(await screen.findByText('https://pay.example/abc')).toBeInTheDocument();
  expect(api.createStayPaymentLink).toHaveBeenCalledWith(1, 'balance');
  expect(api.sendPaymentRequestOfType).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Copier le lien' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Envoyer par e-mail' }));
  await waitFor(() => expect(api.sendPaymentRequestOfType).toHaveBeenCalledWith(1, 'balance'));
  expect(await screen.findByText('Lien envoyé — en attente du paiement')).toBeInTheDocument();
  // The operator goes on as with « Pas maintenant »: the stay stays owed.
  expect(screen.getByText('Le séjour reste dû (rien n\'est encaissé).')).toBeInTheDocument();
});

test('rule 34 — nothing paid yet (acompte and solde both owed): the link is the « full » one', async () => {
  await open(stayDue({
    deposit: { amount: 100, applicable: true, settled: false, due: 100, owned: false, collectible: 100 },
    balance: { amount: 380, applicable: true, settled: false, due: 380, owned: false, collectible: 380 },
  }));
  fireEvent.click(screen.getByRole('button', { name: 'Envoyer un lien de paiement' }));
  await waitFor(() => expect(api.createStayPaymentLink).toHaveBeenCalledWith(1, 'full'));
});

test('rule 34 — no client address: « Envoyer par e-mail » stays disabled, the link can still be copied', async () => {
  await open(stayDue(), { email: null });
  fireEvent.click(screen.getByRole('button', { name: 'Envoyer un lien de paiement' }));
  await screen.findByText('https://pay.example/abc');
  expect(screen.getByRole('button', { name: 'Envoyer par e-mail' })).toBeDisabled();
});

test('rule 34 — while the SAS holds a change of the stay amount the link waits: « Enregistrez d’abord … »', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({ cleaning: { included: true, price: 80 }, reservation: { cautionAmount: 0, email: 'a@b.fr' }, stayPayment: stayDue() }));
  api.previewArrivalSas.mockImplementation(async (id, draft) => {
    const recap = await previewLikeTheServer(api)(id, draft);
    return { ...recap, stayPayment: { ...recap.stayPayment, total: 400, balance: { ...recap.stayPayment.balance, collectible: 400 } } };
  });
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText('Récapitulatif — à percevoir');
  expect(screen.getByRole('button', { name: 'Envoyer un lien de paiement' })).toBeDisabled();
  expect(screen.getByText('Enregistrez d’abord les modifications du séjour.')).toBeInTheDocument();
  expect(api.createStayPaymentLink).not.toHaveBeenCalled();
});

test('rule 34 — a platform stay has no link action (the solde is the OTA payout)', async () => {
  await open(stayDue({ channel: 'platform', platformLabel: 'Booking.com' }));
  expect(screen.queryByRole('button', { name: 'Envoyer un lien de paiement' })).toBeNull();
});
