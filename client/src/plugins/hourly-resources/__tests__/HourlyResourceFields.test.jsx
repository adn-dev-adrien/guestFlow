// specs/plugins/plugins-phase-3c-hourly-resources.md rule 21 — the hourly block of the resource form, drawn
// by the plugin through `resources.fields`.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import HourlyResourceFields from '../HourlyResourceFields';

const DRAFT = { priceType: 'per_hour', price: 30, isComplex: false, minimumUsageMinutes: 60 };

test('the slots appear once the resource is slotted, and every change is a patch', () => {
  const onChange = vi.fn();
  const { rerender } = render(<HourlyResourceFields draft={DRAFT} onChange={onChange} />);
  expect(screen.queryByLabelText("Heure d'ouverture")).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('switch', { name: /Ressource à créneaux/ }));
  expect(onChange).toHaveBeenCalledWith({ isComplex: true });

  rerender(<HourlyResourceFields draft={{ ...DRAFT, isComplex: true }} onChange={onChange} />);
  fireEvent.change(screen.getByLabelText('Montée en chauffe, heures'), { target: { value: '2' } });
  expect(onChange).toHaveBeenLastCalledWith({ heatUpMinutes: 120, durationErrors: {} });
});

// The prices left this block for « Prix » (HourlyPriceGrids, gift-voucher-week-weekend-and-print rule 1): the planning card keeps its evening switch only.
test('the evening switch comes with the planning card, and no price is asked here', () => {
  const onChange = vi.fn();
  render(<HourlyResourceFields draft={{ ...DRAFT, isComplex: true, showsPlanningCard: true }} onChange={onChange} />);
  expect(screen.queryByLabelText(/1re heure/)).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Heure de bascule soir'), { target: { value: '20:00' } });
  expect(onChange).toHaveBeenLastCalledWith({ hourlyEveningStart: '20:00' });
});
