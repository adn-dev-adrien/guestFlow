import React from 'react';
import fs from 'node:fs';
import path from 'node:path';
import { render, screen, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';

import ExtrasSection from '../ExtrasSection';
import { ReservationFormProvider } from '../ReservationFormContext';
import { makeMockContext } from './mockReservationForm';

vi.mock('../../../hooks/usePlugins', () => ({ usePlugin: () => true }));

// specs/pricing/pricing-components.md rule 130 — the resource quantity field converts with the quote line's served `unitMultiplier`.
const PEIGNOIR = { id: 5, name: 'Peignoir', price: 2, priceType: 'per_person_per_night', available: 20 };

function renderWith(setResourceQuantity) {
  const context = makeMockContext({
    displayableResources: [PEIGNOIR],
    form: { selectedResources: [{ resourceId: 5, quantity: 2, totalPrice: 84 }] },
    pricingQuote: { resourceLines: [{ resourceId: 5, unitMultiplier: 21 }] },
    toDisplayedQuantity: (q, m) => q * m,
    toBaseQuantity: (q, m) => q / m,
    setResourceQuantity,
  });
  render(<ReservationFormProvider value={context}><ExtrasSection /></ReservationFormProvider>);
}

test('the field shows quantity × the served multiplier and commits the typed figure ÷ it', () => {
  const setResourceQuantity = vi.fn();
  renderWith(setResourceQuantity);
  const field = screen.getByLabelText('Qté');
  expect(field).toHaveValue('42');
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: '63' } });
  fireEvent.blur(field);
  expect(setResourceQuantity).toHaveBeenCalledWith(5, 3);
});

// specs/pricing/pricing-components.md rule 130 — the browser never recounts persons × nights.
test('no persons × nights product stays in client/src', () => {
  const root = path.resolve(__dirname, '../../..');
  const hits = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== '__tests__' && e.name !== 'node_modules') walk(p); return; }
    if (/\.(js|jsx)$/.test(e.name) && /quantityPersons\s*\*\s*quantityNights|persons\s*\*\s*nights/i.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p));
  });
  walk(root);
  expect(hits).toEqual([]);
});
