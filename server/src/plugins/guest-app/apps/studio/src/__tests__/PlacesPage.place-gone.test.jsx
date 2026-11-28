// specs/guest-app/guest-app-local-amenities.md rule 27 (R22, 2026-11-28) — a place deleted on another screen while this one is open:
// the server's bare `PLACE_NOT_FOUND` reads « Ce lieu n’existe plus. » (never the code), and the list is read again.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PlacesPage from '../pages/PlacesPage';
import { api } from '../services/api';
import { renderStudio } from './studioFixtures';

const CATEGORIES = [{ key: 'boulangerie', label: 'Boulangeries' }];
const BAKERY = {
  id: 3, category: 'boulangerie', nameFr: 'Maison Roux', nameEn: null, commune: 'Satillieu', position: '45.15123, 4.6163', lat: 45.15123, lng: 4.6163, driveMinutes: 4, driveLabel: '4 min en voiture', verifiedLabel: 'vérifié le 1 juil. 2099',
  wasteKind: null, accepts: null, energies: null, phone: null, noteFr: null, noteEn: null, hours: null, published: true, verifiedOn: '2099-07-01', needsReview: false, // date-literal-ok: a calendar day the server sends
};
const listOf = (places) => ({
  estate: { lat: 45.16369, lng: 4.63184, position: '45.16369, 4.63184', communes: [], maxKm: 15 },
  categories: CATEGORIES,
  wasteKinds: [],
  accepts: [],
  energies: [],
  groups: [{ ...CATEGORIES[0], count: places.length, publishedCount: places.length, hiddenFromGuests: places.length === 0, places }],
  reviewCount: 0,
});

const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });

describe('studio api — a place that no longer exists', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('PLACE_NOT_FOUND reads « Ce lieu n’existe plus. »', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(404, { error: 'PLACE_NOT_FOUND' })));
    const { api: real } = await vi.importActual('../services/api');
    const e = await real.deletePlace(3).catch((x) => x);
    expect(e.message).toBe('Ce lieu n’existe plus.');
    expect(e.code).toBe('PLACE_NOT_FOUND');
  });
});

describe('PlacesPage — a place gone elsewhere', () => {
  it('deleting it says so and reads the list again', async () => {
    const places = vi.spyOn(api, 'places').mockResolvedValueOnce(listOf([BAKERY])).mockResolvedValue(listOf([]));
    vi.spyOn(api, 'deletePlace').mockRejectedValue(Object.assign(new Error('Ce lieu n’existe plus.'), { status: 404, code: 'PLACE_NOT_FOUND' }));
    renderStudio(<PlacesPage />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Supprimer Maison Roux' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }));
    expect(await screen.findByText('Ce lieu n’existe plus.')).toBeInTheDocument();
    await waitFor(() => expect(places).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Supprimer Maison Roux' })).toBeNull();
  });
});
