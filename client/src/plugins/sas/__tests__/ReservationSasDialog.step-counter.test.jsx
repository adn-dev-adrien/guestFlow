// specs/design-system/review-2026-10-18-reservations.md rule 3, amended by specs/design-system/ui-review-2026-10-19-operations.md
// rule 3 — the SAS reads « N sur M », and M never grows: a page an answer opens keeps the number of the
// question that opened it.
import { screen } from '@testing-library/react';
import stepNumbering from '../sasStepNumbering';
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
    commitArrivalSas: vi.fn().mockResolvedValue({ ok: true, complementAmount: 0 }),
    commitDepartureSas: vi.fn().mockResolvedValue({ ok: true }),
    getReservationWeatherAlerts: vi.fn().mockResolvedValue({ configured: false, resolved: false, department: null, alerts: [] }),
  },
}));

test('rule 3 — « N sur M », and an opened page keeps its question\'s number', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({
    reservation: { cautionReceived: 1, bedLinenAlert: { type: 'missing' } },
    cleaning: { included: true, price: null },
  }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  // intro, linen, recap — the linen items page is opened by « Pas OK » only.
  expect(screen.getByText('1 sur 3')).toBeInTheDocument();
  clickBtn('Commencer');
  expect(await screen.findByText('2 sur 3')).toBeInTheDocument();
  clickBtn('Pas OK');
  // The linen items page: same number, same total.
  expect(await screen.findByText('2 sur 3')).toBeInTheDocument();
  expect(screen.queryByText(/sur 4/)).toBeNull();
  clickBtn('Suivant');
  expect(await screen.findByText('3 sur 3')).toBeInTheDocument();
});

beforeEach(() => {
  api.previewArrivalSas.mockImplementation(previewLikeTheServer(api));
});

// specs/sas/arrival-sas-rework.md rule 21 — the breakfast and catering sale pages are gone from the arrival.
const ARRIVAL = ['intro', 'portal', 'caution', 'options', 'linen', 'linenItems', 'cleaning', 'breakfast', 'recap'];

test('rule 3 — the total counts the questions; opened pages carry the opener\'s number', () => {
  expect(stepNumbering(ARRIVAL, 'intro')).toEqual({ number: 1, total: 8 });
  expect(stepNumbering(ARRIVAL, 'linen')).toEqual({ number: 5, total: 8 });
  expect(stepNumbering(ARRIVAL, 'linenItems')).toEqual({ number: 5, total: 8 });
  expect(stepNumbering(ARRIVAL, 'breakfast')).toEqual({ number: 7, total: 8 });
  expect(stepNumbering(ARRIVAL, 'recap')).toEqual({ number: 8, total: 8 });
});

test('rule 3 — a booked breakfast is a question; an unknown page has no number', () => {
  expect(stepNumbering(['intro', 'breakfast', 'recap'], 'breakfast')).toEqual({ number: 2, total: 3 });
  expect(stepNumbering(['intro', 'recap'], 'nope')).toBeNull();
});
