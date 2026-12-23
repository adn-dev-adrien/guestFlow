// specs/resources/resource-advised-ignition.md rules 1, 7-8 — the three thermal durations of the hourly block, the form's round trip and its refusals.
import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';

import HourlyResourceFields from '../HourlyResourceFields';
import {
  emptyResource, formFromResource, toResourcePayload, validateResourceForm,
} from '../../../pages/options/resourceForm';

const BASE = {
  ...emptyResource, priceType: 'per_hour', price: 50, isComplex: true, heatUpMinutes: 300, heatRetentionMinutes: 90, ignitionLeadMinutes: 480,
};

function Harness({ initial, seen }) {
  const [draft, setDraft] = useState(initial);
  seen.current = draft;
  const errors = validateResourceForm(draft);
  return <HourlyResourceFields draft={draft} onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))} errors={errors} />;
}
const mount = (initial = BASE) => {
  const seen = { current: null };
  render(<Harness initial={initial} seen={seen} />);
  return seen;
};

test('the three durations read their stored minutes as hours and minutes', () => {
  mount();
  expect(screen.getByLabelText('Montée en chauffe, heures')).toHaveValue('5');
  expect(screen.getByLabelText('Allumage conseillé, heures')).toHaveValue('8');
  expect(screen.getByLabelText('Reste chaude, heures')).toHaveValue('1');
  expect(screen.getByLabelText('Reste chaude, minutes')).toHaveValue('30');
  expect(screen.getByText('Heure du rappel « Allumer » · 8 h 00 (480 min)')).toBeInTheDocument();
});

test('a lead under the heat-up is refused with its reason and listed in the form errors', () => {
  const seen = mount();
  fireEvent.change(screen.getByLabelText('Allumage conseillé, heures'), { target: { value: '4' } });
  expect(screen.getByText('Au moins la montée en chauffe')).toBeInTheDocument();
  expect(validateResourceForm(seen.current).ignitionLeadMinutes).toBe('Au moins la montée en chauffe');
});

test('a duration typed out of bounds blocks the form and is not stored; fixing it unblocks', () => {
  const seen = mount();
  fireEvent.change(screen.getByLabelText('Reste chaude, heures'), { target: { value: '25' } });
  expect(screen.getByText('24 h au plus')).toBeInTheDocument();
  expect(validateResourceForm(seen.current).heatRetentionMinutes).toBe('24 h au plus');
  expect(seen.current.heatRetentionMinutes).toBe(90);
  fireEvent.change(screen.getByLabelText('Reste chaude, heures'), { target: { value: '2' } });
  expect(validateResourceForm(seen.current).heatRetentionMinutes).toBeUndefined();
  expect(seen.current.heatRetentionMinutes).toBe(150);
});

test('emptying the lead sends null (same as the heat-up); the payload carries minutes', () => {
  const seen = mount();
  fireEvent.change(screen.getByLabelText('Allumage conseillé, heures'), { target: { value: '' } });
  fireEvent.change(screen.getByLabelText('Allumage conseillé, minutes'), { target: { value: '' } });
  expect(seen.current.ignitionLeadMinutes).toBeNull();
  const payload = toResourcePayload(seen.current);
  expect(payload.ignitionLeadMinutes).toBeNull();
  expect(payload.heatUpMinutes).toBe(300);
  expect(payload).not.toHaveProperty('durationErrors');
});

test('the form defaults the lead to null, loads it and sends it back', () => {
  expect(emptyResource.ignitionLeadMinutes).toBeNull();
  const stored = {
    ...BASE, name: 'Bain', quantity: 1, propertyIds: [], propertyPricing: {},
  };
  const form = formFromResource(stored);
  expect(form.ignitionLeadMinutes).toBe(480);
  expect(toResourcePayload({ ...form, isComplex: true }).ignitionLeadMinutes).toBe(480);
  expect(formFromResource({ ...stored, ignitionLeadMinutes: null }).ignitionLeadMinutes).toBeNull();
});
