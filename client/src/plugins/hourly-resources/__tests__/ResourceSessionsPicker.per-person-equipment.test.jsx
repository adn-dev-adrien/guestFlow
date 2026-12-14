// specs/resources/per-person-equipment.md rules 18-19 — a hosted session carries a count of the resource's equipment (0 by default), labelled with the article's own name,
// priced by the server's sentence; a resource with no equipment shows no field.
import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { vi } from 'vitest';
import ResourceSessionsPicker from '../ResourceSessionsPicker';
import { catalogueApi } from '../../../services/catalogueApi';

vi.mock('../../../services/catalogueApi', () => ({ catalogueApi: { getResourceEquipmentPrice: vi.fn() } }));

const RESOURCE = {
  id: 3, name: 'Bain', openTime: '08:00', closeTime: '22:00', slotDuration: 60, minimumUsageMinutes: 60, equipmentArticleRef: 'option:9', sessionMaxPeople: 8,
};
const STAY = { startDate: '2099-03-01', endDate: '2099-03-03' };
const SESSIONS = [{ date: '2099-03-02', start: '10:00', end: '11:00' }];

beforeEach(() => {
  vi.clearAllMocks();
  catalogueApi.getResourceEquipmentPrice.mockImplementation((id, count) => Promise.resolve({
    label: 'Peignoir', count, text: count > 0 ? `${count} × 8 € = ${count * 8} €` : '',
  }));
});

test('rule 19 — the count is labelled with the article\'s name in the plural and starts at 0', async () => {
  render(<ResourceSessionsPicker resource={RESOURCE} sessions={SESSIONS} stay={STAY} onSessionsChange={vi.fn()} />);
  const field = await screen.findByLabelText('Peignoirs');
  expect(field).toHaveValue('0');
});

test('rule 19 — a committed count is written on the session and the server\'s price sentence is shown', async () => {
  const onSessionsChange = vi.fn();
  const { rerender } = render(<ResourceSessionsPicker resource={RESOURCE} sessions={SESSIONS} stay={STAY} onSessionsChange={onSessionsChange} />);
  fireEvent.click((await screen.findAllByRole('button', { name: 'Ajouter un peignoir' }))[0]);
  expect(onSessionsChange).toHaveBeenCalledWith([{ ...SESSIONS[0], equipment: 1 }]);
  rerender(<ResourceSessionsPicker resource={RESOURCE} sessions={[{ ...SESSIONS[0], equipment: 2 }]} stay={STAY} onSessionsChange={onSessionsChange} />);
  expect(await screen.findByText('2 × 8 € = 16 €')).toBeInTheDocument();
  await waitFor(() => expect(catalogueApi.getResourceEquipmentPrice).toHaveBeenCalledWith(3, 2));
});

test('rule 2 — a resource with no equipment article shows no count and asks nothing', () => {
  render(<ResourceSessionsPicker resource={{ ...RESOURCE, equipmentArticleRef: null }} sessions={SESSIONS} stay={STAY} onSessionsChange={vi.fn()} />);
  expect(screen.queryByLabelText('Peignoirs')).not.toBeInTheDocument();
  expect(catalogueApi.getResourceEquipmentPrice).not.toHaveBeenCalled();
});
