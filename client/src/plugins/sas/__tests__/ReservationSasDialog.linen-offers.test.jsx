// specs/linen/bathrobe-stay-option.md rules 8-10 — the arrival SAS offers the towels and the bathrobes on ONE page, a row per article
// with its add toggle and its count; the counts and the answers ride the draft (intent only), the prices come from the preview.
import React from 'react';
import { screen, fireEvent, waitFor } from '@testing-library/react';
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

const LINEN = { available: true, unitPrice: 4, priceType: 'per_person', persons: 5, nights: 2, amount: 20, label: 'Linge de toilette', defaultCount: 5, maxCount: 6 };
const ROBE = { available: true, unitPrice: 5, priceType: 'per_stay', persons: 3, nights: 2, amount: 15, label: 'Peignoir', defaultCount: 3, maxCount: 6, count: 3 };
const payload = (over = {}) => sasPayload({ reservation: { cautionReceived: 1, adults: 2, teens: 1, children: 2 }, cleaning: { included: true, price: null }, ...over });

beforeEach(() => {
  vi.clearAllMocks();
  api.previewArrivalSas.mockImplementation(previewLikeTheServer(api));
});

const open = async () => {
  renderDialog({ mode: 'arrival' });
  await screen.findByText('Commencer');
  clickBtn('Commencer');
};

test('both offerable: one page « Linge de toilette et peignoirs », a row each, « Continuer » last', async () => {
  api.getReservationSas.mockResolvedValue(payload({ bathLinen: LINEN, bathrobe: ROBE }));
  await open();
  await screen.findByRole('group', { name: 'Peignoir' });
  expect(screen.getByRole('group', { name: 'Linge de toilette' })).toBeInTheDocument();
  expect(screen.getByText('Linge de toilette et peignoirs')).toBeInTheDocument();
  expect(screen.getByText(/5,00\s€ l’unité/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /Moins de/ })).toBeNull();
  const buttons = screen.getAllByRole('button').map((b) => b.textContent);
  expect(buttons.indexOf('Continuer')).toBeGreaterThan(buttons.indexOf('Ajouter'));
});

test('adding the bathrobe shows its count; − and + move it, « Revenir à N » puts the default back; the draft carries the count', async () => {
  api.getReservationSas.mockResolvedValue(payload({ bathLinen: LINEN, bathrobe: ROBE }));
  await open();
  await screen.findByRole('group', { name: 'Peignoir' });
  clickBtn('Ajouter : Peignoir');
  const count = screen.getByRole('textbox', { name: 'Peignoirs' });
  expect(count.value).toBe('3');
  fireEvent.click(screen.getByRole('button', { name: 'Moins de peignoir' }));
  expect(screen.getByRole('textbox', { name: 'Peignoirs' }).value).toBe('2');
  clickBtn('Revenir à 3');
  expect(screen.getByRole('textbox', { name: 'Peignoirs' }).value).toBe('3');
  fireEvent.click(screen.getByRole('button', { name: 'Moins de peignoir' }));
  clickBtn('Continuer');
  await screen.findByText('Récapitulatif — complément à percevoir');
  expect(await screen.findByText(/Peignoir : 2 × 5,00\s€ = 10,00\s€/)).toBeInTheDocument();
  clickBtn('Valider et terminer');
  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  const body = api.commitArrivalSas.mock.calls[0][1];
  expect([body.bathrobeAdded, body.bathrobeCount, body.bathLinenAdded]).toEqual([true, 2, false]);
  expect(body).not.toHaveProperty('bathLinenPersons');
});

test('only the bathrobe offerable: that article alone, the page named after it', async () => {
  api.getReservationSas.mockResolvedValue(payload({ bathrobe: ROBE }));
  await open();
  await screen.findByRole('group', { name: 'Peignoir' });
  expect(screen.queryByRole('group', { name: 'Linge de toilette' })).toBeNull();
  clickBtn('Continuer');
  await screen.findByText('Récapitulatif — complément à percevoir');
  clickBtn('Valider et terminer');
  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  const body = api.commitArrivalSas.mock.calls[0][1];
  expect(body.bathrobeAdded).toBe(false);
  expect(body.bathLinenAdded).toBeUndefined();
});

test('none offerable: no step, every answer stays undefined', async () => {
  api.getReservationSas.mockResolvedValue(payload());
  await open();
  await screen.findByText('Récapitulatif — complément à percevoir');
  clickBtn('Valider et terminer');
  await waitFor(() => expect(api.commitArrivalSas).toHaveBeenCalledTimes(1));
  const body = api.commitArrivalSas.mock.calls[0][1];
  expect([body.bathrobeAdded, body.bathLinenAdded]).toEqual([undefined, undefined]);
});

test('reopened: a bathrobe the SAS sold comes back added, with its stored count', async () => {
  api.getReservationSas.mockResolvedValue(payload({
    reservation: { cautionReceived: 1, arrivalSasDoneAt: '2026-08-03 10:00:00' }, // date-literal-ok: nothing compares it with today
    bathrobe: { ...ROBE, sasOrigin: true, count: 4 },
  }));
  await open();
  await screen.findByRole('group', { name: 'Peignoir' });
  expect(screen.getByRole('button', { name: 'Retirer : Peignoir' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('textbox', { name: 'Peignoirs' }).value).toBe('4');
  expect(screen.getByRole('button', { name: 'Revenir à 3' })).toBeInTheDocument();
});
