// specs/guest-app/guest-app.md rule 117 (loop December 2 round 2, guest-app-maps-sw-c1) — the page hands the worker the reads the home needs by name,
// whatever its resource timings hold: a first read still in flight when the worker takes the page is otherwise cached nowhere.
import { describe, expect, it } from 'vitest';
import { setLanguage, warmReads } from '../services/api';

describe('warmReads', () => {
  it('rule 117: lists /me, /lodging and /booklet as absolute same-origin URLs', () => {
    setLanguage(null);
    expect(warmReads()).toEqual(['/me', '/lodging', '/booklet'].map((p) => `${window.location.origin}/public/v1/guest${p}`));
  });
  it('rule 120: adds the paths a module shown later needs', () => {
    setLanguage(null);
    expect(warmReads(['/places']).slice(3)).toEqual([`${window.location.origin}/public/v1/guest/places`]);
  });
  it('rule 117: carries the page\'s language, like the api\'s own requests', () => {
    setLanguage('en');
    expect(warmReads()).toEqual(['/me', '/lodging', '/booklet'].map((p) => `${window.location.origin}/public/v1/guest${p}?lang=en`));
    setLanguage(null);
  });
});
