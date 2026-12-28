// specs/guest-app/guest-app-ev-charging.md rules 4, 13b — the home's « Prise VE » line: when it shows, what it says, the dialog it opens,
// the push's `?prise-ve=1`, and the reads that fail.
import React from 'react';
import { act, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import guestAppApi from '../guestAppApi';
import EvChargingHomeLine from '../EvChargingHomeLine';
import {
  jean, payerOf, renderWith, view,
} from './evChargingFixtures';

vi.mock('../guestAppApi', () => ({ default: { getEvCharging: vi.fn(), setEvPayer: vi.fn() } }));

const line = () => screen.findByRole('region', { name: 'Prise VE' });
const dialog = () => screen.queryByRole('dialog', { name: 'Prise VE' });
const settled = () => waitFor(() => expect(guestAppApi.getEvCharging).toHaveBeenCalled());

beforeEach(() => {
  vi.clearAllMocks();
  guestAppApi.setEvPayer.mockResolvedValue({ notes: [] });
});
afterEach(() => vi.useRealTimers());

it('a stay can pay: the owner, the state and « Facturer un séjour »', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view());
  renderWith(<EvChargingHomeLine />);
  const section = await line();
  expect(section).toHaveTextContent('Votre véhicule');
  expect(section).toHaveTextContent('En charge · 7,2 kW');
  expect(screen.getByRole('button', { name: 'Facturer un séjour' })).toBeInTheDocument();
});

it('a guest pays, even with no other stay: name, lodging, kWh, amount and « Changer »', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean), candidates: [] }));
  renderWith(<EvChargingHomeLine />);
  const section = await line();
  expect(section).toHaveTextContent('Jean Martin · Le Gîte');
  expect(section).toHaveTextContent('12,3 kWh · 4,31 € · En charge · 7,2 kW');
  expect(screen.getByRole('button', { name: 'Changer' })).toBeInTheDocument();
});

it.each([
  ['no socket chosen', view({ configured: false, candidates: [], socket: undefined })],
  ['no stay can pay and nobody does', view({ candidates: [] })],
])('%s: nothing is drawn', async (_, answer) => {
  guestAppApi.getEvCharging.mockResolvedValue(answer);
  renderWith(<EvChargingHomeLine />);
  await settled();
  await act(async () => {});
  expect(screen.queryByRole('region', { name: 'Prise VE' })).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('the action opens the dialog; closing it reads the socket again', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view());
  renderWith(<EvChargingHomeLine />);
  await userEvent.click(await screen.findByRole('button', { name: 'Facturer un séjour' }));
  expect(await screen.findByRole('radiogroup', { name: 'Qui paie la recharge ?' })).toBeInTheDocument();
  const reads = guestAppApi.getEvCharging.mock.calls.length;
  await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(dialog()).toBeNull());
  expect(guestAppApi.getEvCharging.mock.calls.length).toBeGreaterThan(reads);
});

it('the push address opens the dialog; closing removes `prise-ve` and keeps the other parameters', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ payer: payerOf(jean) }));
  const { probe } = renderWith(<EvChargingHomeLine />, '/?prise-ve=1&vue=jour');
  expect(await screen.findByRole('dialog', { name: 'Prise VE' })).toBeInTheDocument();
  await userEvent.click(await screen.findByRole('button', { name: 'Annuler' }));
  await waitFor(() => expect(dialog()).toBeNull());
  expect(probe.search).toBe('?vue=jour');
});

it('already on the home, the address arriving later opens the dialog', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view());
  const { probe } = renderWith(<EvChargingHomeLine />);
  await line();
  expect(dialog()).toBeNull();
  await act(async () => { probe.go('/?prise-ve=1'); });
  expect(await screen.findByRole('dialog', { name: 'Prise VE' })).toBeInTheDocument();
});

it('the push address with nothing to show: the parameter is dropped, no dialog', async () => {
  guestAppApi.getEvCharging.mockResolvedValue(view({ configured: false, candidates: [], socket: undefined }));
  const { probe } = renderWith(<EvChargingHomeLine />, '/?prise-ve=1');
  await waitFor(() => expect(probe.search).toBe(''));
  expect(dialog()).toBeNull();
});

it('a failed first read is said, with a retry that draws the line', async () => {
  guestAppApi.getEvCharging.mockRejectedValueOnce(new Error('réseau'));
  guestAppApi.getEvCharging.mockResolvedValue(view());
  renderWith(<EvChargingHomeLine />);
  expect(await screen.findByText('Impossible de lire la prise VE.')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  expect(await line()).toBeInTheDocument();
});

it('reads every 30 s while the page is visible, and a failed poll keeps the line', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  guestAppApi.getEvCharging.mockResolvedValue(view());
  renderWith(<EvChargingHomeLine />);
  await line();
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(guestAppApi.getEvCharging).toHaveBeenCalledTimes(1);
  hidden.mockReturnValue(false);
  guestAppApi.getEvCharging.mockRejectedValue(new Error('réseau'));
  await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
  expect(guestAppApi.getEvCharging).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('region', { name: 'Prise VE' })).toBeInTheDocument();
  expect(screen.queryByText('Impossible de lire la prise VE.')).toBeNull();
  hidden.mockRestore();
});
