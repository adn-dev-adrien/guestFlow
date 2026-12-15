// specs/sas/arrival-complement-gap-lines.md rule 6 — the arrival SAS recap lists the gap lines of the complement the server itemises (read-only,
// with the arithmetic the server shaped); the dialog computes nothing.
import { screen } from '@testing-library/react';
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
    commitArrivalSas: vi.fn(() => Promise.resolve({ ok: true, complementAmount: 0 })),
    commitDepartureSas: vi.fn(() => Promise.resolve({ ok: true })),
    getReservationWeatherAlerts: vi.fn(() => Promise.resolve({ configured: false, resolved: false, department: null, alerts: [] })),
  },
}));

const gap = (label, detail, real, qty = 1) => ({
  key: null, group: 'existing', label, ...(detail ? { detail } : {}), qty, unitPrice: real, real, billed: real, offerable: false, offered: false,
});

beforeEach(() => {
  vi.clearAllMocks();
  const server = previewLikeTheServer(api);
  api.previewArrivalSas.mockImplementation(async (...args) => {
    const recap = await server(...args);
    return {
      ...recap,
      lines: [...recap.lines, gap('Voyageur supplémentaire', '1 × 25 € × 2 nuits', 50), gap('Linge de toilette', '1 × 8 €', 8), gap('Complément de taxe de séjour', '1,20 € × 1 adulte × 2 nuits', 2.4)],
      existingTotal: 60.4,
      arrivalComplementTotal: 60.4,
    };
  });
});

test('the recap names each gap line with its arithmetic, none of them offerable', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({ reservation: { cautionAmount: 0, complementAmount: 60.4 }, cleaning: { included: true, price: null } }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByText('Récapitulatif — complément à percevoir');
  expect(await screen.findByText('Voyageur supplémentaire · 1 × 25 € × 2 nuits : 50,00 €')).toBeInTheDocument();
  expect(screen.getByText('Linge de toilette · 1 × 8 € : 8,00 €')).toBeInTheDocument();
  expect(screen.getByText('Complément de taxe de séjour · 1,20 € × 1 adulte × 2 nuits : 2,40 €')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '✓ Offert' })).toBeNull();
});
