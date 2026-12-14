// specs/reservations/multi-property-stays.md rule 17 — the welcome pack of a multi fiche is asked property by property, for the people placed there, and each line comes
// back tagged with its property; a privatization sends no request at all.
import { renderHook, waitFor } from '@testing-library/react';
import { vi } from 'vitest';

import { catalogueApi } from '../../services/catalogueApi';
import useComposedWelcomePack from '../useComposedWelcomePack';

vi.mock('../../services/catalogueApi', () => ({ catalogueApi: { getWelcomePack: vi.fn() } }));

const GROUPS = [{ propertyId: 1, adults: 2, children: 1 }, { propertyId: 2, adults: 3, children: 0 }];
const DAYS = { startDate: '2099-08-14', endDate: '2099-08-17', checkInTime: '15:00', checkOutTime: '10:00', platform: 'direct', today: '2099-01-01' };

beforeEach(() => { catalogueApi.getWelcomePack.mockReset(); });

test('each property is asked its own pack for the people placed there, and the lines are tagged with their property', async () => {
  catalogueApi.getWelcomePack.mockImplementation(async (propertyId) => ({ lines: [{ optionId: 21, mode: 'quantity', quantity: propertyId }] }));
  const { result } = renderHook(() => useComposedWelcomePack({ enabled: true, groups: GROUPS, ...DAYS }));
  await waitFor(() => expect(result.current).toHaveLength(2));
  expect(result.current.map((l) => [l.propertyId, l.optionId, l.quantity])).toEqual([[1, 21, 1], [2, 21, 2]]);
  expect(catalogueApi.getWelcomePack).toHaveBeenCalledWith(1, expect.objectContaining({ adults: 2, children: 1, teens: 0 }));
  expect(catalogueApi.getWelcomePack).toHaveBeenCalledWith(2, expect.objectContaining({ adults: 3, children: 0 }));
});

test('a property whose request fails has no line; the other keeps its pack', async () => {
  catalogueApi.getWelcomePack.mockImplementation(async (propertyId) => {
    if (propertyId === 1) throw new Error('down');
    return { lines: [{ optionId: 21, mode: 'quantity', quantity: 1 }] };
  });
  const { result } = renderHook(() => useComposedWelcomePack({ enabled: true, groups: GROUPS, ...DAYS }));
  await waitFor(() => expect(result.current).toHaveLength(1));
  expect(result.current[0].propertyId).toBe(2);
});

test('disabled (a privatization, a saved fiche) it asks nothing and returns nothing', () => {
  const { result } = renderHook(() => useComposedWelcomePack({ enabled: false, groups: GROUPS, ...DAYS }));
  expect(result.current).toEqual([]);
  expect(catalogueApi.getWelcomePack).not.toHaveBeenCalled();
});
