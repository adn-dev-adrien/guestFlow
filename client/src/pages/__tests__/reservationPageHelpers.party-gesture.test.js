import { withPartyGesture } from '../reservation/reservationPageHelpers';

// specs/sas/offer-whole-complement.md rule 12 — removing the added people is a gesture on the party as it stood: any party edit drops it.
describe('withPartyGesture', () => {
  const prev = { adults: 3, teens: 0, children: 0, removeAddedGuests: true, notes: 'x' };

  test('a party edit resets removeAddedGuests (last gesture wins)', () => {
    expect(withPartyGesture(prev, { adults: 4 })).toEqual({ ...prev, adults: 4, removeAddedGuests: false });
    expect(withPartyGesture(prev, { children: 1 }).removeAddedGuests).toBe(false);
  });

  test('another field keeps it', () => {
    expect(withPartyGesture(prev, { notes: 'y' })).toEqual({ ...prev, notes: 'y' });
  });

  test('the toggle itself is not undone by the party it names', () => {
    expect(withPartyGesture({ ...prev, removeAddedGuests: false }, { removeAddedGuests: true }).removeAddedGuests).toBe(true);
  });
});
