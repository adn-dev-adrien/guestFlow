// specs/resources/hourly-resource-booking-notice.md rule 1, UI / UX — « Prévenance client (h) » beside the heat-up and the retention of a slotted resource.
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import HourlyResourceFields from '../HourlyResourceFields';
import { emptyResource, formFromResource, toResourcePayload } from '../../../pages/options/resourceForm';

const DRAFT = { priceType: 'per_hour', price: 50, isComplex: true, minimumUsageMinutes: 60 };

test('the field reads the stored hours, 0 by default, bounded 0 to 48 whole hours, and sends the typed value as a patch', () => {
  const onChange = vi.fn();
  render(<HourlyResourceFields draft={DRAFT} onChange={onChange} />);
  const field = screen.getByLabelText('Prévenance client (h)');
  expect(field).toHaveValue(0);
  expect(field).toHaveAttribute('min', '0');
  expect(field).toHaveAttribute('max', '48');
  expect(field).toHaveAttribute('step', '1');
  expect(screen.getByText('Délai minimum pour réserver en ligne un créneau à froid')).toBeInTheDocument();
  fireEvent.change(field, { target: { value: '5' } });
  expect(onChange).toHaveBeenLastCalledWith({ bookingNoticeHours: 5 });
});

test('the form defaults to 0, loads the stored value and sends it as typed (the server alone judges the range)', () => {
  expect(emptyResource.bookingNoticeHours).toBe(0);
  const stored = {
    ...DRAFT, name: 'Bain', quantity: 1, propertyIds: [], propertyPricing: {}, bookingNoticeHours: 5,
  };
  expect(formFromResource(stored).bookingNoticeHours).toBe(5);
  expect(toResourcePayload({ ...formFromResource(stored), isComplex: true }).bookingNoticeHours).toBe(5);
  expect(toResourcePayload({ ...formFromResource(stored), bookingNoticeHours: 49 }).bookingNoticeHours).toBe(49);
  expect(toResourcePayload({ ...formFromResource(stored), priceType: 'per_stay' }).bookingNoticeHours).toBe(0);
});
