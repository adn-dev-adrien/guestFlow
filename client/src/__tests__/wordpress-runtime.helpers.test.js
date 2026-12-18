// specs/site/wordpress-connector-lean-pass.md rule 6 — the helpers every block shares, in assets/runtime.js.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RUNTIME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../integrations/wordpress/guestflow-booking/assets/runtime.js');

let GF;
beforeEach(() => {
  window.GFBooking = { restUrl: '/x', nonce: 'n', i18n: {}, locale: 'fr-FR' };
  new Function(fs.readFileSync(RUNTIME, 'utf8'))(); // eslint-disable-line no-new-func
  GF = window.GFBooking;
});
afterEach(() => { vi.useRealTimers(); delete window.GFBooking; });

test('isoOf and addMonths: local dates, the first of the month, across December', () => {
  expect(GF.isoOf(new Date(2026, 0, 5))).toBe('2026-01-05'); // date-literal-ok: pure formatting of a given date
  expect(GF.addMonths(new Date(2026, 11, 18), 1).getTime()).toBe(new Date(2027, 0, 1).getTime());
  expect(GF.addMonths(new Date(2026, 0, 31), -1).getTime()).toBe(new Date(2025, 11, 1).getTime());
  expect(GF.addMonths(new Date(2026, 5, 9), 0).getTime()).toBe(new Date(2026, 5, 1).getTime());
});

test('httpsUrl: true only for a parsable https URL', () => {
  expect(GF.httpsUrl('https://pay.example/x')).toBe(true);
  ['http://pay.example', 'javascript:alert(1)', 'data:text/html,x', '', null, undefined, 'not a url', 12].forEach((u) => expect(GF.httpsUrl(u), String(u)).toBe(false));
});

test('ok: the data of a 2xx answer, else null', () => {
  expect(GF.ok({ status: 200, body: { data: { a: 1 } } })).toEqual({ a: 1 });
  expect(GF.ok({ status: 201, body: { data: { a: 1 } } })).toEqual({ a: 1 });
  expect(GF.ok({ status: 409, body: { data: { a: 1 } } })).toBeNull();
  expect(GF.ok({ status: 200, body: {} })).toBeNull();
  expect(GF.ok({ status: 200 })).toBeNull();
  expect(GF.ok(undefined)).toBeNull();
});

test('monthGrid: Monday first, aria-hidden weekday headings, empty cells before the 1st, one cell per day', () => {
  // February 2027 starts on a Monday; March 2027 on a Monday too, December 2026 on a Tuesday, January 2027 on a Friday.
  const cell = (iso, d) => { const n = document.createElement('i'); n.dataset.iso = iso; n.textContent = d; return n; };
  const dec = GF.monthGrid(2026, 11, cell);
  const heads = dec.querySelectorAll('.gf-cal-dow');
  expect(heads).toHaveLength(7);
  heads.forEach((h) => expect(h.getAttribute('aria-hidden')).toBe('true'));
  expect(dec.querySelectorAll('.gf-empty-cell')).toHaveLength(1);
  expect(dec.querySelectorAll('i')).toHaveLength(31);
  expect(dec.querySelector('i').dataset.iso).toBe('2026-12-01'); // date-literal-ok: a given month's grid, compared with no clock
  expect(GF.monthGrid(2027, 0, cell).querySelectorAll('.gf-empty-cell')).toHaveLength(4);
  expect(GF.monthGrid(2027, 1, cell).querySelectorAll('.gf-empty-cell')).toHaveLength(0);
  expect(GF.monthGrid(2028, 1, cell).querySelectorAll('i')).toHaveLength(29);
});

test('poll: stops when a step says so, gives up after `tries` steps', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let n = 0;
  const gaveUp = vi.fn();
  GF.poll(() => { n += 1; return Promise.resolve(n === 3); }, { every: 3000, tries: 5, onGiveUp: gaveUp });
  for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(3000);
  expect(n).toBe(3);
  expect(gaveUp).not.toHaveBeenCalled();

  let m = 0;
  GF.poll(() => { m += 1; return Promise.resolve(false); }, { every: 3000, tries: 4, onGiveUp: gaveUp });
  for (let i = 0; i < 8; i++) await vi.advanceTimersByTimeAsync(3000);
  expect(m).toBe(4);
  expect(gaveUp).toHaveBeenCalledTimes(1);
});

test('scrollTo centres the node, smoothly unless the visitor asked for reduced motion', () => {
  const node = { scrollIntoView: vi.fn() };
  window.matchMedia = vi.fn(() => ({ matches: false }));
  GF.scrollTo(node);
  expect(node.scrollIntoView).toHaveBeenLastCalledWith({ block: 'center', behavior: 'smooth' });
  window.matchMedia = vi.fn(() => ({ matches: true }));
  GF.scrollTo(node);
  expect(node.scrollIntoView).toHaveBeenLastCalledWith({ block: 'center', behavior: 'auto' });
  expect(() => GF.scrollTo(null)).not.toThrow();
  delete window.matchMedia;
});

test('query and EMAIL_RE', () => {
  window.history.pushState({}, '', '/p?gf_token=abc');
  expect(GF.query('gf_token')).toBe('abc');
  expect(GF.query('nope')).toBeNull();
  expect(GF.EMAIL_RE.test('jo@example.com')).toBe(true);
  expect(GF.EMAIL_RE.test('jo@x')).toBe(false);
  window.history.pushState({}, '', '/');
});
