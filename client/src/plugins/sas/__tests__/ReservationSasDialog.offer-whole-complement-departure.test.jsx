// specs/sas/offer-whole-complement.md rules 3, 5, 13 — « Tout offrir » in the departure recap: the recalled gap lines of the arrival
// complement go in one gesture, the added people as ONE gesture, intent only to the server.
import { screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import { reservationsApi } from '../../../services/reservationsApi';
import { sasPayload, renderDialog, clickBtn } from './sasFixtures';
import { departureRecapFor } from './sasPreviewFake';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    previewDepartureSas: vi.fn(),
    commitArrivalSas: vi.fn(),
    commitDepartureSas: vi.fn(),
    getReservationWeatherAlerts: vi.fn().mockResolvedValue({ configured: false, resolved: false, department: null, alerts: [] }),
  },
}));

const PAYLOAD = sasPayload({
  reservation: { cautionAmount: 0 },
  cleaning: { included: false, price: 80 },
  linenItems: [{ id: 4, label: 'Serviette', price: 6.5, category: 'bath' }],
});

const gap = (key, label, real, extra = {}) => ({ key, group: 'recalled', label, qty: 1, unitPrice: real, real, billed: real, offerable: true, offered: false, ...extra });

// The server's answer: the recalled gap lines follow the intent of the draft.
function answer(draft) {
  const base = departureRecapFor(PAYLOAD, draft);
  const removing = draft.removeAddedGuests === true;
  const keys = new Set(draft.offeredGapKeys || []);
  const recalled = [
    gap('gap:accommodation', 'Voyageur supplémentaire', 75, { addedGuests: true, offered: removing }),
    gap('gap:opt:60', 'Linge de toilette', 16, { offered: keys.has('gap:opt:60') }),
  ].map((l) => ({ ...l, billed: l.offered ? 0 : l.real }));
  const recallTotal = recalled.reduce((s, l) => s + l.billed, 0);
  const own = base.lines.filter((l) => l.group !== 'recalled');
  const grandTotal = base.endOfStayTotal + recallTotal;
  return {
    ...base,
    lines: [...own, ...recalled],
    recall: { shown: true, framing: 'merged', total: recallTotal },
    grandTotal,
    settleable: grandTotal > 0,
    addedGuestsRemoval: { adults: 1, others: 0, text: '1 adulte sera retiré de la réservation' },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  reservationsApi.getReservationSas.mockResolvedValue(PAYLOAD);
  reservationsApi.previewDepartureSas.mockImplementation(async (id, draft) => answer(draft));
  reservationsApi.commitDepartureSas.mockResolvedValue({ ok: true, recap: null, warning: null });
});

test('« Tout offrir » offers every recalled gap line, the added people as one gesture, with a note and no amount sent', async () => {
  renderDialog({ mode: 'departure' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText(/fait correctement/);
  clickBtn('Pas OK');
  await screen.findByText(/serviettes, les peignoirs et les draps sont-ils tous là/);
  clickBtn('Oui');
  await screen.findByText(/Clés du logement récupérées/);
  clickBtn('Oui');
  await screen.findByText(/bon état/i);
  clickBtn('Oui');
  await screen.findByText(/Total à percevoir/);

  clickBtn('Tout offrir');
  await waitFor(() => expect(screen.getByText('✓ Tout offert')).toBeTruthy());
  await waitFor(() => expect(reservationsApi.previewDepartureSas.mock.calls.at(-1)[1].offeredGapKeys).toEqual(['gap:opt:60']));
  const draft = reservationsApi.previewDepartureSas.mock.calls.at(-1)[1];
  expect(draft.offeredGapKeys).toEqual(['gap:opt:60']);
  expect(draft.removeAddedGuests).toBe(true);
  expect(JSON.stringify(draft)).not.toMatch(/amount|total|price/i);
  expect(screen.getByText(/1 adulte sera retiré de la réservation à la validation du SAS/)).toBeTruthy();
});
