// specs/settings/settings-fewer-fields.md rule 23 — one field « Durée minimale » (the shortest session and the step of the start times),
// shown for every resource sold by the hour, not only the slotted ones; « Temps minimum d'utilisation » is gone.
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { vi } from 'vitest';

import HourlyResourceFields from '../HourlyResourceFields';

test('« Durée minimale » is the only minimum, for a resource that is not slotted too, and a pick is a patch of slotDuration', () => {
  const onChange = vi.fn();
  render(<HourlyResourceFields draft={{ priceType: 'per_hour', isComplex: false, slotDuration: 5 }} onChange={onChange} />);
  expect(screen.queryByText("Temps minimum d'utilisation")).toBeNull();
  expect(screen.getAllByText('Durée minimale').length).toBeGreaterThan(0);
  fireEvent.mouseDown(screen.getByText('5 min'));
  fireEvent.click(within(screen.getByRole('listbox')).getByText('2 heures'));
  expect(onChange).toHaveBeenCalledWith({ slotDuration: 120 });
});

test('a slotted resource shows it once, not twice', () => {
  render(<HourlyResourceFields draft={{ priceType: 'per_hour', isComplex: true, slotDuration: 60 }} onChange={vi.fn()} />);
  expect(screen.getAllByText('1 heure')).toHaveLength(1);
});
