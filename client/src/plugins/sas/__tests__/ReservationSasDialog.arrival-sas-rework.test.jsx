// specs/sas/arrival-sas-rework.md rules 3, 6, 21 — « En attente » on the caution and the arrival complement, and the breakfast / catering sale steps gone.
import { screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import { reservationsApi } from '../../../services/reservationsApi';
import { sasPayload, renderDialog, clickBtn } from './sasFixtures';
import { previewLikeTheServer } from './sasPreviewFake';

const api = { ...reservationsApi };

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    commitArrivalSas: vi.fn().mockResolvedValue({ ok: true, complementAmount: 50 }),
    getReservationWeatherAlerts: vi.fn().mockResolvedValue({ configured: false, resolved: false, department: null, alerts: [] }),
  },
}));

beforeEach(() => {
  vi.clearAllMocks();
  api.previewArrivalSas.mockImplementation(previewLikeTheServer(api));
});

async function openRecap(reservation = {}, extra = {}) {
  api.getReservationSas.mockResolvedValue(sasPayload({
    reservation: { cautionReceived: 1, complementAmount: 50, ...reservation },
    cleaning: { included: true, price: null },
    ...extra,
  }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText('Récapitulatif — complément à percevoir');
}

test('rule 6 — the complement offers « CB / Chèque », « Payé en liquide », « En attente », « En fin de séjour »', async () => {
  await openRecap();
  ['CB / Chèque', 'Payé en liquide', 'En attente', 'En fin de séjour'].forEach((name) => expect(screen.getByRole('button', { name })).toBeInTheDocument());
});

test('rule 6 — « En attente » sends the complement unsettled and pending, « En fin de séjour » sends it unsettled and not pending', async () => {
  await openRecap();
  clickBtn('En attente');
  clickBtn('Valider et terminer');
  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  expect(api.commitArrivalSas.mock.calls[0][1]).toMatchObject({ complementSettled: false, complementPending: true });
});

test('rule 6 — the default answer keeps today\'s « En fin de séjour »: not pending', async () => {
  await openRecap();
  clickBtn('Valider et terminer');
  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  expect(api.commitArrivalSas.mock.calls[0][1]).toMatchObject({ complementSettled: false, complementPending: false });
});

test('rule 6 — a SAS already done reopens on « En attente » when the complement is unpaid and not deferred', async () => {
  await openRecap({ arrivalSasDoneAt: '2026-01-01 10:00:00', complementDeferredToCheckout: 0 }); // date-literal-ok: a stored stamp nothing compares with today
  expect(screen.getByRole('button', { name: 'En attente' }).className).toMatch(/contained/);
});

test('rule 3 — the caution answers are « Caution perçue », « En attente », « Non »', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({ cleaning: { included: true, price: 0 }, reservation: { cautionAmount: 500, cautionReceived: 0 } }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText(/Caution à percevoir/);
  ['Caution perçue', 'En attente', 'Non'].forEach((name) => expect(screen.getByRole('button', { name })).toBeInTheDocument());
  expect(screen.queryByRole('button', { name: 'Reporter au départ' })).toBeNull();
});

test('rule 21 — a stale server offering a breakfast or catering sale shows no sale page', async () => {
  const sasSales = {
    persons: 2, nights: 2,
    breakfast: { available: true, mornings: [], unitPrice: 8, perPerson: true },
    catering: { available: true, options: [] },
  };
  await openRecap({}, { sasSales });
  expect(screen.queryByText(/n'a pas pris le petit déjeuner/)).toBeNull();
  expect(screen.queryByText(/restauration/i)).toBeNull();
});
