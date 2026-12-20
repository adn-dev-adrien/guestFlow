// specs/linen/bathrobe-stay-option.md rule 2 — a hosted guest pays the property's price of the equipment: the picker names the stay's property when it asks the server for the price of a count.
import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceSessionsPicker from '../ResourceSessionsPicker';
import { catalogueApi } from '../../../services/catalogueApi';

vi.mock('../../../services/catalogueApi', () => ({ catalogueApi: { getResourceEquipmentPrice: vi.fn() } }));

const RESOURCE = {
  id: 3, name: 'Bain', openTime: '08:00', closeTime: '22:00', slotDuration: 60, minimumUsageMinutes: 60, equipmentArticleRef: 'option:9', sessionMaxPeople: 8,
};
const SESSIONS = [{ date: '2099-03-02', start: '10:00', end: '11:00', equipment: 2 }];

beforeEach(() => {
  vi.clearAllMocks();
  catalogueApi.getResourceEquipmentPrice.mockImplementation((id, count) => Promise.resolve({ label: 'Peignoir', count, text: count > 0 ? '2 × 5 € = 10 €' : '' }));
});

test('the price of the count is asked for the stay\'s property', async () => {
  render(<ResourceSessionsPicker resource={RESOURCE} sessions={SESSIONS} stay={{ startDate: '2099-03-01', endDate: '2099-03-03', propertyId: 7 }} onSessionsChange={vi.fn()} />);
  expect(await screen.findByText('2 × 5 € = 10 €')).toBeInTheDocument();
  await waitFor(() => expect(catalogueApi.getResourceEquipmentPrice).toHaveBeenCalledWith(3, 2, 7));
  expect(catalogueApi.getResourceEquipmentPrice).toHaveBeenCalledWith(3, 0, 7);
});

test('no property on the stay (a visit, a new fiche): the call is the one it always was', async () => {
  render(<ResourceSessionsPicker resource={RESOURCE} sessions={SESSIONS} stay={{ startDate: '2099-03-01', endDate: '2099-03-03' }} onSessionsChange={vi.fn()} />);
  await waitFor(() => expect(catalogueApi.getResourceEquipmentPrice).toHaveBeenCalledWith(3, 2));
});
