import { describe, it, expect } from 'vitest';
import { backUrlWithFocus } from '../reservation/reservationPageHelpers';

// specs/planning/planning-two-views.md rule 16 (and rule 4: the filter is the screen's, the fiche never adds one).
describe('backUrlWithFocus', () => {
  it('adds no logement when the screen left was « Tous les logements »', () => {
    const url = backUrlWithFocus('/planning?vue=occupation&year=2026&month=11', 1, '2026-12-01', '2026-12-04'); // date-literal-ok: an address built by hand, compared with nothing
    expect(url).not.toContain('logement');
    expect(url).toContain('focusStartDate=2026-12-01'); // date-literal-ok: the address above
  });
  it('keeps the logement of a property grid', () => {
    expect(backUrlWithFocus('/planning?vue=occupation&logement=2', 1, '2026-12-01', '')).toContain('logement=1'); // date-literal-ok: an address built by hand
  });
  it('leaves other origins alone', () => {
    expect(backUrlWithFocus('/clients', 1, 'a', 'b')).toBe('/clients');
  });
});
