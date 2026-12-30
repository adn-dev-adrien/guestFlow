// specs/guest-app/guest-app-ev-charging.md rule 12 — the departure SAS step « Arrêter et facturer ».
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import guestAppApi from '../guestAppApi';
import SasEvChargeStep from '../SasEvChargeStep';

vi.mock('../guestAppApi', () => ({ default: { setEvPayer: vi.fn() } }));

const data = { evCharge: { reservationId: 7, energyLabel: '12,3 kWh', amountLabel: '4,31 €', sinceLabel: 'depuis 14 h 02', priceLabel: '0,35 € / kWh' } };

it('stops the charge for the stay, keeps its summary for the rest of the dialog, then reads the SAS again', async () => {
  guestAppApi.setEvPayer.mockResolvedValue({ summary: 'Facturé · 12,3 kWh · 4,31 €', notes: [] });
  const onRefresh = vi.fn();
  const onChange = vi.fn();
  render(<SasEvChargeStep data={data} onChange={onChange} onRefresh={onRefresh} />);
  expect(screen.getByText('Charge en cours · 12,3 kWh · 4,31 €')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Arrêter et facturer' }));
  await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  expect(guestAppApi.setEvPayer).toHaveBeenCalledWith(null, { expectedPayerId: 7 });
  expect(onChange).toHaveBeenCalledWith({ done: { summary: 'Facturé · 12,3 kWh · 4,31 €', notes: [] } });
});

it('the done state shows the summary and the server’s notes once the charge is no longer in the SAS data', () => {
  render(<SasEvChargeStep data={{}} value={{ done: { summary: 'Recharge arrêtée', notes: ['Compteur incohérent : ligne à saisir à la main'] } }} />);
  expect(screen.getByText('Recharge arrêtée · Compteur incohérent : ligne à saisir à la main')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Arrêter et facturer' })).toBeNull();
});

it('nothing consumed reads « Rien consommé »', () => {
  render(<SasEvChargeStep data={{}} value={{ done: { summary: 'Rien consommé', notes: [] } }} />);
  expect(screen.getByText('Rien consommé')).toBeInTheDocument();
});

it('a failure is shown and nothing is refreshed', async () => {
  guestAppApi.setEvPayer.mockRejectedValue(new Error('La maison ne répond pas.'));
  const onRefresh = vi.fn();
  render(<SasEvChargeStep data={data} onRefresh={onRefresh} />);
  await userEvent.click(screen.getByRole('button', { name: 'Arrêter et facturer' }));
  expect(await screen.findByText('La maison ne répond pas.')).toBeInTheDocument();
  expect(onRefresh).not.toHaveBeenCalled();
});

it('another stay pays by now: the refusal is said and the SAS data is read again, so the step leaves', async () => {
  guestAppApi.setEvPayer.mockRejectedValue(Object.assign(new Error('Le payeur a changé entre-temps : choisir à nouveau.'), { code: 'EV_PAYER_CHANGED' }));
  const onRefresh = vi.fn();
  render(<SasEvChargeStep data={data} onRefresh={onRefresh} />);
  await userEvent.click(screen.getByRole('button', { name: 'Arrêter et facturer' }));
  await waitFor(() => expect(onRefresh).toHaveBeenCalledTimes(1));
});
