// Collecting the stay at check-in — specs/sas/collect-stay-payment-at-check-in.md
//
// One file per subject (CLAUDE.md §9): two features appending their cases no longer collide on
// the last line of a shared suite. Fixtures used by more than one subject live in ./sasFixtures.
import { screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import api from '../../../api';
import { sasPayload, stayDue, renderDialog, clickBtn, stayPageReady } from './sasFixtures';
import { previewLikeTheServer } from './sasPreviewFake';

// Every plugin active — the Solio configuration these tests describe (specs/plugins/plugins-phase-0-foundation.md).
vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

// Mock the API the dialog consumes.
vi.mock('../../../api', () => ({
  default: {
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    commitArrivalSas: vi.fn().mockResolvedValue({ ok: true, complementAmount: 85 }),
    commitDepartureSas: vi.fn().mockResolvedValue({ ok: true }),
    // Weather alerts (specs/guest-app/checkin-weather-alerts.md) — fired in the background on arrival open.
    // Default to "no alert" so the wizard flow under test is unchanged.
    getReservationWeatherAlerts: vi.fn().mockResolvedValue({ configured: false, resolved: false, department: null, alerts: [] }),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  // specs/sas/sas-arrival-total-server-side.md — the recap renders what the server previews.
  api.previewArrivalSas.mockImplementation(previewLikeTheServer(api));
});

// ── Stay settled in the recap's « Règlement du séjour » (no page of its own, §3.2 amended 2026-12-01) — specs/sas/collect-stay-payment-at-check-in.md ──────────────────────────────

// specs/sas/collect-stay-payment-at-check-in.md rule 6
test('arrival SAS: the stay step is absent when nothing is owed on the séjour', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({
    // Cleaning included → no ménage page: these cases are about the stay step only.
    cleaning: { included: true, price: 80 }, reservation: { cautionAmount: 0 } }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText('Récapitulatif — complément à percevoir');
  expect(screen.queryByText('Séjour à régler :')).toBeNull();
  expect(screen.queryByText('Règlement du séjour')).toBeNull();
});

// specs/sas/collect-stay-payment-at-check-in.md §3.2 (amended 2026-12-01) — one settlement summary: no « Séjour à régler » page, the recap settles the owed stay.
test('arrival SAS: no « Séjour à régler » page — the recap settles the owed stay', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({
    cleaning: { included: true, price: 80 },
    reservation: { cautionAmount: 0 }, stayPayment: stayDue(),
  }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText('Récapitulatif — à percevoir');
  expect(screen.queryByText('Séjour à régler :')).toBeNull();
  expect(await screen.findByText(/Séjour : 480,00 €/)).toBeInTheDocument();
  expect(screen.getByText('Règlement du séjour')).toBeInTheDocument();
  await stayPageReady();
  clickBtn('CB / Chèque');
  clickBtn('Valider et terminer');
  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  expect(api.commitArrivalSas.mock.calls[0][1].stayPaid).toBe(true);
  expect(api.commitArrivalSas.mock.calls[0][1].displayedStayDue).toBe(480);
});

// specs/sas/collect-stay-payment-at-check-in.md rule 10
test('arrival SAS: « CB / Chèque » on the stay step commits stayPaid without the caisse interne', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({
    // Cleaning included → no ménage page: these cases are about the stay step only.
    cleaning: { included: true, price: 80 },
    reservation: { cautionAmount: 0 }, stayPayment: stayDue(),
  }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');

  // UI9-1 — the amount is the plan's: the recap draws it once the preview answers.
  await screen.findByText('Récapitulatif — à percevoir');
  expect(await screen.findByText(/Séjour : 480,00 €/)).toBeInTheDocument();
  // Direct channel → no platform warning.
  expect(screen.queryByText(/versé par la plateforme/)).toBeNull();
  await stayPageReady();
  clickBtn('CB / Chèque');
  clickBtn('Valider et terminer');

  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  const payload = api.commitArrivalSas.mock.calls[0][1];
  expect(payload.stayPaid).toBe(true);
  expect(payload.stayPaidCash).toBe(false);
});

// specs/sas/collect-stay-payment-at-check-in.md rule 10
test('arrival SAS: « Payé en liquide » on the stay commits the caisse interne', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({
    // Cleaning included → no ménage page: these cases are about the stay step only.
    cleaning: { included: true, price: 80 },
    reservation: { cautionAmount: 0 }, stayPayment: stayDue(),
  }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');

  await stayPageReady();
  clickBtn('Payé en liquide');
  expect(screen.getByText('Encaissé en caisse interne (hors comptabilité).')).toBeInTheDocument();
  clickBtn('Valider et terminer');

  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  const payload = api.commitArrivalSas.mock.calls[0][1];
  expect(payload.stayPaid).toBe(true);
  expect(payload.stayPaidCash).toBe(true);
});

// specs/sas/collect-stay-payment-at-check-in.md rule 11
test('arrival SAS: « Pas maintenant » is the default — validating writes no stay payment', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({
    // Cleaning included → no ménage page: these cases are about the stay step only.
    cleaning: { included: true, price: 80 },
    reservation: { cautionAmount: 0 }, stayPayment: stayDue(),
  }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');

  await screen.findByText('Récapitulatif — à percevoir');
  expect(await screen.findByText("Le séjour reste dû (rien n'est encaissé).")).toBeInTheDocument();
  clickBtn('Valider et terminer');

  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  const payload = api.commitArrivalSas.mock.calls[0][1];
  expect(payload.stayPaid).toBe(false);
  expect(payload.stayPaidCash).toBe(false);
});

// specs/sas/collect-stay-payment-at-check-in.md rule 9
test('arrival SAS: an OTA stay warns that the solde is the platform payout, and pre-selects nothing', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({
    // Cleaning included → no ménage page: these cases are about the stay step only.
    cleaning: { included: true, price: 80 },
    reservation: { cautionAmount: 0, platform: 'airbnb' },
    stayPayment: stayDue({ channel: 'platform', platformLabel: 'Airbnb' }),
  }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');

  await screen.findByText('Récapitulatif — à percevoir');
  expect(await screen.findByText(/versé par la plateforme après le séjour/)).toBeInTheDocument();
  expect(screen.getByText("Le séjour reste dû (rien n'est encaissé).")).toBeInTheDocument();
});

// specs/sas/collect-stay-payment-at-check-in.md rule 12
test('arrival SAS: a re-opened SAS pre-selects the mode it recorded, and can undo it', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({
    // Cleaning included → no ménage page: these cases are about the stay step only.
    cleaning: { included: true, price: 80 },
    reservation: {
      cautionAmount: 0, arrivalSasDoneAt: '2026-07-10 16:00:00', complementPaid: 0, complementAmount: 0,
    },
    stayPayment: stayDue({
      total: 480, paid: true, paidCash: true,
      balance: { amount: 480, applicable: true, settled: true, due: 0, owned: true, collectible: 480 },
    }),
  }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');

  await screen.findByText('Récapitulatif — à percevoir');
  // The amount survives the re-open: it is what THIS SAS collected, not what is still owed.
  expect(await screen.findByText(/Séjour : 480,00 €/)).toBeInTheDocument();
  expect(screen.getByText('Encaissé en caisse interne (hors comptabilité).')).toBeInTheDocument();
  clickBtn('Pas maintenant');
  clickBtn('Valider et terminer');

  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  const payload = api.commitArrivalSas.mock.calls[0][1];
  expect(payload.stayPaid).toBe(false);
});

// Superseded on 2026-08-30 by specs/payments/single-payment-at-check-in.md: when BOTH sides are collectible
// the recap now asks once, because that is what happens at the door. The two independent settlements
// this spec introduced are still there — one tap away, behind « Régler séparément » — because the
// case the independent settlements were written for (one side collected, the other deferred) is real.
// specs/sas/collect-stay-payment-at-check-in.md rules 21-23 — le séjour et le complément gardent
// chacun leur bloc, et le récap porte le total combiné à percevoir à l'arrivée.
test('arrival SAS recap: both sides listed, and « Régler séparément » restores the two settlements', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({
    // Cleaning included → no ménage page: these cases are about the stay step only.
    cleaning: { included: true, price: 80 },
    reservation: { cautionAmount: 0, complementAmount: 50, complementPaid: 0 },
    stayPayment: stayDue(),
  }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');

  await screen.findByText('Récapitulatif — à percevoir');
  expect(await screen.findByText(/Séjour : 480,00 €/)).toBeInTheDocument();
  expect(screen.getByText(/Total complément : 50,00 €/)).toBeInTheDocument();
  expect(screen.getByText(/Total à percevoir à l'arrivée : 530,00 €/)).toBeInTheDocument();
  // One gesture by default — the guest hands over one card.
  expect(screen.getByText('Règlement')).toBeInTheDocument();

  // …and the two independent settlements are one tap away: the stay keeps « Pas maintenant », the
  // complement « En fin de séjour ».
  clickBtn('Régler séparément');
  expect(await screen.findByText('Règlement du séjour')).toBeInTheDocument();
  expect(screen.getByText('Règlement du complément')).toBeInTheDocument();
});
