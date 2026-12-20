// specs/settings/settings-fewer-fields.md rule 23 — one « Durée minimale » while the shortest session and the step of the start times agree;
// a resource whose two differ keeps its two fields (nothing may change what it sells).
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { vi } from 'vitest';

import HourlyResourceFields from '../HourlyResourceFields';

test('a slotted resource whose step and minimum agree shows one « Durée minimale », and a pick writes both', () => {
  const onChange = vi.fn();
  render(<HourlyResourceFields draft={{ priceType: 'per_hour', isComplex: true, slotDuration: 60, minimumUsageMinutes: 60 }} onChange={onChange} />);
  expect(screen.getAllByText('Durée minimale').length).toBeGreaterThan(0);
  expect(screen.queryByText("Temps minimum d'utilisation")).toBeNull();
  expect(screen.queryByText('Pas des heures de début')).toBeNull();
  fireEvent.mouseDown(screen.getByText('1 heure'));
  fireEvent.click(within(screen.getByRole('listbox')).getByText('2 heures'));
  expect(onChange).toHaveBeenCalledWith({ slotDuration: 120, minimumUsageMinutes: 120 });
});

test('a slotted resource whose step and minimum differ keeps its two fields', () => {
  render(<HourlyResourceFields draft={{ priceType: 'per_hour', isComplex: true, slotDuration: 30, minimumUsageMinutes: 120 }} onChange={vi.fn()} />);
  expect(screen.getAllByText("Temps minimum d'utilisation").length).toBeGreaterThan(0);
  expect(screen.getAllByText('Pas des heures de début').length).toBeGreaterThan(0);
  expect(screen.queryByText('Durée minimale')).toBeNull();
});

test('a resource that is not slotted has the minimum alone, written to the minimum alone', () => {
  const onChange = vi.fn();
  render(<HourlyResourceFields draft={{ priceType: 'per_hour', isComplex: false, slotDuration: 5, minimumUsageMinutes: 60 }} onChange={onChange} />);
  expect(screen.getAllByText('Durée minimale').length).toBeGreaterThan(0);
  fireEvent.mouseDown(screen.getByText('1 heure'));
  fireEvent.click(within(screen.getByRole('listbox')).getByText('30 min'));
  expect(onChange).toHaveBeenCalledWith({ minimumUsageMinutes: 30 });
});
