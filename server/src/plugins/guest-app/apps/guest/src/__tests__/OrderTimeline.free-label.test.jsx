// specs/guest-app/guest-app-bath-session-access.md rule 18 (loop December R2, guest-app-bath-demo-6a) — the timeline of a free order prints the server's `freeLabel`
// when it sends one (« Mon bain »: « Offerte »), and keeps « Offerte avec le séjour » for a stay.
import { describe, expect, it } from 'vitest';
import { timelineSteps } from '../components/OrderTimeline';

const t = (key) => ({ 'tl.received': 'Reçue', 'tl.free': 'Offerte avec le séjour' }[key] || key);
const base = { status: 'confirmed', payment: 'none', createdAt: '2099-07-07T17:00:00Z' };

describe('OrderTimeline — free order', () => {
  it('rule 18: a session order says « Offerte », not « avec le séjour »', () => {
    expect(timelineSteps({ ...base, freeLabel: 'Offerte' }, t, 'fr')[1].title).toBe('Offerte');
  });
  it('rule 18: a stay order keeps « Offerte avec le séjour »', () => {
    expect(timelineSteps(base, t, 'fr')[1].title).toBe('Offerte avec le séjour');
  });
});
