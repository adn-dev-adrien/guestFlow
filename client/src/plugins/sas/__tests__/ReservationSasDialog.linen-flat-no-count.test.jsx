// specs/linen/bathrobe-stay-option.md §10 (LOW a) — a bath linen the server offers with no count (not priced per person: `maxCount` 0) shows no count field.
import React from 'react';
import { screen } from '@testing-library/react';
import { expect, test, vi, beforeEach } from 'vitest';
import { reservationsApi } from '../../../services/reservationsApi';
import { renderDialog, sasPayload, clickBtn } from './sasFixtures';
import { previewLikeTheServer } from './sasPreviewFake';

const api = { ...reservationsApi };

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));
vi.mock('../../../services/reservationsApi', () => ({
  reservationsApi: {
    getReservationSas: vi.fn(),
    previewArrivalSas: vi.fn(),
    previewDepartureSas: vi.fn(),
    commitArrivalSas: vi.fn().mockResolvedValue({ ok: true, complementAmount: 85 }),
    commitDepartureSas: vi.fn().mockResolvedValue({ ok: true }),
    getReservationWeatherAlerts: vi.fn().mockResolvedValue({ configured: false, resolved: false, department: null, alerts: [] }),
  },
}));

const FLAT = { available: true, unitPrice: 20, priceType: 'per_stay', persons: 5, nights: 2, amount: 20, label: 'Linge de toilette', defaultCount: 0, maxCount: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  api.previewArrivalSas.mockImplementation(previewLikeTheServer(api));
});

test('a bath linen with no count has no count field once added', async () => {
  api.getReservationSas.mockResolvedValue(sasPayload({ reservation: { cautionReceived: 1, adults: 2, teens: 1, children: 2 }, cleaning: { included: true, price: null }, bathLinen: FLAT }));
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
  await screen.findByRole('group', { name: 'Linge de toilette' });
  clickBtn('Ajouter : Linge de toilette');
  expect(screen.queryByRole('textbox', { name: 'Personnes' })).toBeNull();
  expect(screen.queryByRole('button', { name: /Moins de/ })).toBeNull();
});
