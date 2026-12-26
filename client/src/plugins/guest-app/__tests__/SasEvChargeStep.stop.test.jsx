// specs/guest-app/guest-app-ev-charging.md rule 12 — the departure SAS step « Arrêter et facturer ».
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import guestAppApi from '../guestAppApi';
import SasEvChargeStep from '../SasEvChargeStep';

vi.mock('../guestAppApi', () => ({ default: { setEvPayer: vi.fn() } }));

const data = { evCharge: { energyLabel: '12,3 kWh', amountLabel: '4,31 €', sinceLabel: 'depuis 14 h 02', priceLabel: '0,35 € / kWh' } };

it('stops the charge for the stay then reads the SAS again', async () => {
  guestAppApi.setEvPayer.mockResolvedValue({});
  const onRefresh = vi.fn();
  render(<SasEvChargeStep data={data} onRefresh={onRefresh} />);
  expect(screen.getByText('Recharge en cours · 12,3 kWh · 4,31 €')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Arrêter et facturer' }));
  await waitFor(() => expect(onRefresh).toHaveBeenCalled());
  expect(guestAppApi.setEvPayer).toHaveBeenCalledWith(null);
});

it('a failure is shown and nothing is refreshed', async () => {
  guestAppApi.setEvPayer.mockRejectedValue(new Error('La maison ne répond pas.'));
  const onRefresh = vi.fn();
  render(<SasEvChargeStep data={data} onRefresh={onRefresh} />);
  await userEvent.click(screen.getByRole('button', { name: 'Arrêter et facturer' }));
  expect(await screen.findByText('La maison ne répond pas.')).toBeInTheDocument();
  expect(onRefresh).not.toHaveBeenCalled();
});
