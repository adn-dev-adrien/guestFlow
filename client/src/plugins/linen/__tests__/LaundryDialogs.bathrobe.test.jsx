// specs/linen/bathrobe-stay-option.md rule 14 — the bathrobe is a type of the manual additions and of the extra trip (per-type quantities), and the day card names the stock left.
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

const previewLaundryExtraTrip = vi.fn();
vi.mock('../../../api', () => ({ default: { previewLaundryExtraTrip: (...args) => previewLaundryExtraTrip(...args) } }));

import LaundryExtraTripDialog from '../LaundryExtraTripDialog';
import LaundryManualAdditionsDialog from '../LaundryManualAdditionsDialog';
import LaundryDayCard from '../LaundryDayCard';

const BLOCK = (over = {}) => ({
  singleBeds: 0, doubleBeds: 0, babyBeds: 0, largeTowels: 0, mediumTowels: 0, smallTowels: 0, bathMats: 0, bathrobes: 0, ...over,
});

test('extra trip: a partial pick-up offers the bathrobes at the laundry, capped by the pool, and sends their count', async () => {
  previewLaundryExtraTrip.mockResolvedValue({ date: '2026-08-20', dropOff: BLOCK(), atLaundry: BLOCK({ bathrobes: 4 }) });
  const onSave = vi.fn();
  render(<LaundryExtraTripDialog open mode="create" date="2026-08-20" onSave={onSave} onClose={() => {}} />);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Enregistrer' })).not.toBeDisabled());
  fireEvent.click(screen.getByLabelText('Récupérer une partie'));
  expect(screen.getByText('Peignoir')).toBeInTheDocument();
  expect(screen.getByText('(4 à la blanchisserie)')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Diminuer' }));
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(onSave).toHaveBeenCalledWith('2026-08-20', expect.objectContaining({ pickUpAll: false, pickUp: expect.objectContaining({ bathrobes: 3 }) }));
});

test('manual additions: a Peignoir field in the family « Serviettes et peignoirs », sent as bathrobes', () => {
  const onSave = vi.fn();
  render(<LaundryManualAdditionsDialog open date="2026-10-27" onSave={onSave} onClose={() => {}} />);
  expect(screen.getByText('Serviettes et peignoirs')).toBeInTheDocument();
  fireEvent.click(screen.getAllByRole('button', { name: '+' }).at(-1));
  fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
  expect(onSave).toHaveBeenCalledWith('2026-10-27', expect.objectContaining({ bathrobes: 1 }));
});

test('the day card reads the bathrobes in the towels and the stock left', () => {
  render(
    <LaundryDayCard
      data={{ kind: 'regular', dropOff: BLOCK({ largeTowels: 3, bathrobes: 4 }), pickUp: BLOCK() }}
      inventoryAfter={{ bathrobe: -2 }}
    />,
  );
  expect(screen.getByText('3 grandes · 4 peignoirs')).toBeInTheDocument();
  expect(screen.getByText('−2 peignoirs')).toBeInTheDocument();
});
