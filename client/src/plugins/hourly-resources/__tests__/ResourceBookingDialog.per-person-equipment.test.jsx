// specs/resources/per-person-equipment.md rules 5, 23 — a team booking of a resource with an equipment per person declares its people (2 by default), the price preview
// re-quotes with them and the equipment line the server returns is shown; a resource without equipment asks nothing.
import React from 'react';
import { vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../../api', () => ({
  __esModule: true,
  default: {
    getOccupiedSlots: vi.fn(() => Promise.resolve({ occupiedSlots: [] })),
    getClientPicker: vi.fn(() => Promise.resolve({ options: [] })),
    getProperties: vi.fn(() => Promise.resolve([])),
    previewResourceBooking: vi.fn(),
  },
}));

import api from '../../../api';
import ResourceBookingDialog from '../ResourceBookingDialog';

const RESOURCE = {
  id: 3, name: 'Bain fictif', isComplex: 1, priceType: 'per_hour', openTime: '08:00', closeTime: '22:00', slotDuration: 30, minimumUsageMinutes: 60, equipmentArticleRef: 'option:9', sessionMaxPeople: 8,
};
const BOOKING = { id: 9, date: '2099-02-13', startTime: '18:00', endTime: '20:00', clientName: 'Alex', notes: '', paid: false };
const PRICE = (extra = {}) => ({
  total: 100, pricing: 'banded', rateGrid: 'external', durationMinutes: 120, freeMinutesApplied: 0, billedMinutes: 120, grossTotal: 100, bands: [], freeValue: 0, lines: [], vat: null, ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  api.previewResourceBooking.mockResolvedValue(PRICE({ equipment: { label: 'Personne supplémentaire', included: 2, units: 2, cents: 1600 } }));
});

test('rule 23 — the party starts at 2, travels in the draft and the equipment line of the answer is shown', async () => {
  render(<ResourceBookingDialog open resource={RESOURCE} booking={BOOKING} onClose={vi.fn()} onSave={vi.fn()} onDelete={() => {}} />);
  expect(await screen.findByLabelText('Personnes')).toHaveValue('2');
  await waitFor(() => expect(api.previewResourceBooking).toHaveBeenCalled());
  expect(api.previewResourceBooking.mock.calls[0][0]).toMatchObject({ resourceId: 3, people: 2 });
  expect(await screen.findByText('Personne supplémentaire × 2')).toBeInTheDocument();
});

test('rule 23 — another party re-quotes', async () => {
  render(<ResourceBookingDialog open resource={RESOURCE} booking={BOOKING} onClose={vi.fn()} onSave={vi.fn()} onDelete={() => {}} />);
  const party = await screen.findByLabelText('Personnes');
  fireEvent.click(party.closest('.MuiFormControl-root').querySelector('button[aria-label="Augmenter"]'));
  await waitFor(() => expect(api.previewResourceBooking.mock.calls.some(([draft]) => draft.people === 3)).toBe(true));
});

test('rule 2 — a resource with no equipment has no party field and sends none', async () => {
  api.previewResourceBooking.mockResolvedValue(PRICE());
  render(<ResourceBookingDialog open resource={{ ...RESOURCE, equipmentArticleRef: null }} booking={BOOKING} onClose={vi.fn()} onSave={vi.fn()} onDelete={() => {}} />);
  await waitFor(() => expect(api.previewResourceBooking).toHaveBeenCalled());
  expect(screen.queryByLabelText('Personnes')).not.toBeInTheDocument();
  expect(api.previewResourceBooking.mock.calls[0][0]).not.toHaveProperty('people');
});
