// specs/sas/offer-whole-complement.md rules 3, 5, 8.bis — « Tout offrir » beside the total of the arrival recap: every offerable line at once,
// the added people as ONE gesture (their line and their tax), a note instead of a dialog, intent only to the server.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import { reservationsApi } from '../../../services/reservationsApi';
import { sasPayload, renderDialog, clickBtn } from './sasFixtures';

const api = { ...reservationsApi };

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    commitArrivalSas: vi.fn(() => Promise.resolve({ ok: true, complementAmount: 0 })),
    commitDepartureSas: vi.fn(() => Promise.resolve({ ok: true })),
    getReservationWeatherAlerts: vi.fn(() => Promise.resolve({ configured: false, resolved: false, department: null, alerts: [] })),
  },
}));

const GAP = (key, label, real, extra = {}) => ({ key, group: 'existing', label, qty: 1, unitPrice: real, real, offerable: true, ...extra });

// What the server answers for a draft: the lines' state follows the intent, the total is theirs.
function serverFor(draft) {
  const removing = draft.removeAddedGuests === true;
  const keys = new Set(draft.offeredGapKeys || []);
  const lines = [
    { ...GAP('gap:accommodation', 'Voyageur supplémentaire', 75, { addedGuests: true }), offered: removing },
    { ...GAP('gap:tax', 'Complément de taxe de séjour', 3.6, { addedGuests: true }), offered: removing },
    { ...GAP('gap:opt:60', 'Linge de toilette', 16), offered: keys.has('gap:opt:60') },
  ].map((l) => ({ ...l, billed: l.offered ? 0 : l.real }));
  const total = Math.round(lines.reduce((s, l) => s + l.billed, 0) * 100) / 100;
  return {
    lines, existingTotal: total, addedTotal: 0, arrivalComplementTotal: total, stayDue: 0, totalAtArrival: total, unifiable: false, complementOpen: true, nothingToCollect: total === 0,
    supplementOutsideComplement: 0, adjusted: null, sales: { breakfast: null, catering: { options: [], amount: 0 } },
    stayPayment: { applicable: false, total: 0 }, addedGuestsRemoval: { adults: 1, others: 0, text: '1 adulte sera retiré de la réservation' },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  api.previewArrivalSas.mockImplementation(async (id, draft) => serverFor(draft));
});

async function openRecap() {
  api.getReservationSas.mockResolvedValue(sasPayload({
    reservation: {
      cautionAmount: 0,
      complementAmount: 94.6,
      options: [{ lineId: 804, optionId: 12, title: 'Balade', inComplement: 1, offered: 0, totalPrice: 45, originalTotalPrice: 45, unitPrice: 45, billedUnits: 1, quantity: 1 }],
    },
    cleaning: { included: true, price: null },
  }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText('Prestations réservées');
  clickBtn('Suivant');
  await screen.findByText('Récapitulatif — complément à percevoir');
}

test('« Tout offrir » offers the gap lines by key and the added people as one gesture, then bills everything back', async () => {
  await openRecap();
  expect(await screen.findByText(/Total complément|Total/)).toBeTruthy();
  clickBtn('Tout offrir');
  await screen.findByRole('button', { name: '✓ Tout offert' });
  await waitFor(() => expect(api.previewArrivalSas.mock.calls.at(-1)[1]).toMatchObject({ offeredGapKeys: ['gap:opt:60'], removeAddedGuests: true }));
  expect(screen.getAllByRole('button', { name: '✓ Offert' })).toHaveLength(3);
  expect(screen.getByText('1 adulte sera retiré de la réservation à la validation du SAS')).toBeTruthy();
  clickBtn('✓ Tout offert');
  await screen.findByRole('button', { name: 'Tout offrir' });
  await waitFor(() => expect(api.previewArrivalSas.mock.calls.at(-1)[1]).toMatchObject({ offeredGapKeys: [], removeAddedGuests: false }));
  expect(screen.queryByText(/sera retiré de la réservation/)).toBeNull();
});

test('offering the added person\'s line toggles their tax too, and the commit carries the intent only', async () => {
  await openRecap();
  fireEvent.click(screen.getAllByRole('button', { name: 'Offrir' })[0]);
  await waitFor(() => expect(screen.getAllByRole('button', { name: '✓ Offert' })).toHaveLength(2));
  clickBtn('En attente');
  fireEvent.click(await screen.findByRole('button', { name: 'Valider et terminer' }));
  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  expect(api.commitArrivalSas.mock.calls[0][1]).toMatchObject({ offeredGapKeys: [], removeAddedGuests: true });
});
