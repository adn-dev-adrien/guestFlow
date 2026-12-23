// specs/guest-app/guest-app-early-late-booking.md rule 16 — a lowering says what the server decided: « À rembourser » for money paid, « Retiré de la note » for lines still on the note.
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { stubApi } from './guestFixtures';
import {
  FREE_QUOTE, LISTING, arrivalRoutes, chooseHour, openSheet,
} from './arrivalTimeFixtures';

afterEach(() => vi.restoreAllMocks());

describe('« Vos horaires » — the lowering notice', () => {
  it('paid hours: « À rembourser »', async () => {
    stubApi(arrivalRoutes({ 'POST /arrival-time/quote': { ...FREE_QUOTE, refund: 125, refundLabel: '125 €' } }));
    await openSheet();
    await chooseHour('Arrivée', '17 h');
    expect(await screen.findByText('À rembourser : 125 €')).toBeInTheDocument();
    expect(screen.queryByText(/Retiré de la note/)).toBeNull();
  });

  it('hours still on the note: « Retiré de la note », never « À rembourser »', async () => {
    stubApi(arrivalRoutes({ 'POST /arrival-time/quote': { ...FREE_QUOTE, takenOff: 125, takenOffLabel: '125 €' }, 'GET /arrival-time': LISTING }));
    await openSheet();
    await chooseHour('Arrivée', '17 h');
    expect(await screen.findByText('Retiré de la note : 125 €')).toBeInTheDocument();
    expect(screen.queryByText(/À rembourser/)).toBeNull();
  });
});
