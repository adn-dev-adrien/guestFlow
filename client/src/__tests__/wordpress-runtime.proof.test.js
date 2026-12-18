// specs/site/wordpress-connector-lean-pass.md rule 5 — one proof of work for every tunnel: GF.proof() of assets/runtime.js.
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bookingContainer, catalogueRoutes, loadBlock, nextMonthDays } from './wordpressBookingFixtures';

const RUNTIME = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../integrations/wordpress/guestflow-booking/assets/runtime.js');
const days = nextMonthDays(10, 13);

afterEach(() => { document.body.innerHTML = ''; delete window.GFBooking; delete window.GFPow; });

const refusal = (code, issue) => ({ status: 400, body: { error: { code, message: 'Refusé.', ...(issue ? { details: [{ issue }] } : {}) } } });

function runtime() {
  window.GFBooking = { restUrl: '/x', nonce: 'n', i18n: {} };
  new Function(fs.readFileSync(RUNTIME, 'utf8'))(); // eslint-disable-line no-new-func
  return window.GFBooking;
}

test('retryable(): a challenge or proof refusal is retried unless the request carried none at all', () => {
  const { retryable } = runtime().proof();
  ['missing'].forEach((issue) => expect(retryable(refusal('CHALLENGE_INVALID', issue))).toBe(false));
  ['forged', 'expired', 'tooFast', 'wrong', 'used', 'tooEasy'].forEach((issue) => expect(retryable(refusal('CHALLENGE_INVALID', issue)), issue).toBe(true));
  expect(retryable(refusal('CHALLENGE_INVALID'))).toBe(true);
  expect(retryable(refusal('PROOF_INVALID'))).toBe(true);
  expect(retryable(refusal('PROOF_INVALID', 'missing'))).toBe(false);
  expect(retryable(refusal('VALIDATION_FAILED'))).toBe(false);
  expect(retryable({ status: 200, body: { data: {} } })).toBe(false);
  expect(retryable({ status: 500, body: { error: 'PLUGIN_INACTIVE' } })).toBe(false);
  expect(retryable(null)).toBe(false);
});

test('attach(): without a Worker nor GFPow the request goes without a proof, and spend() fetches the next challenge', async () => {
  const GF = runtime();
  const calls = [];
  GF.api = (method, p) => { calls.push(p); return Promise.resolve({ status: 200, body: { data: { salt: 's', difficulty: 1 } } }); };
  const proof = GF.proof();
  const hooks = [];
  const body = await proof.attach({ a: 1 }, { solving: () => hooks.push('solving'), sending: () => hooks.push('sending') });
  expect(body).toEqual({ a: 1 });
  expect(hooks).toEqual(['solving', 'sending']);
  expect(calls).toEqual(['/booking-requests/challenge']);
  proof.spend();
  expect(calls).toHaveLength(2);
});

// Each send waits out the 3.2 s a challenge must age (GuestFlow refuses a faster request).
describe('a booking send refused on its challenge', { timeout: 25000 }, () => {
  async function send(answer) {
    window.GFPow = { search: () => 7 };
    bookingContainer();
    const routes = catalogueRoutes((method, p) => {
      if (p === '/booking-requests/challenge') return { status: 200, body: { data: { salt: 's', difficulty: 1 } } };
      if (p === '/booking-requests') return answer();
      return null;
    });
    const ctx = loadBlock('blocks/booking/view.js', { routes });
    await userEvent.click(await screen.findByRole('button', { name: days.a.label }));
    await userEvent.click(screen.getByRole('button', { name: days.b.label }));
    await userEvent.type(screen.getByLabelText('Prénom *'), 'Jo');
    await userEvent.type(screen.getByLabelText('Nom *'), 'Martin');
    await userEvent.type(screen.getByLabelText('E-mail *'), 'jo@example.com');
    await userEvent.type(screen.getByLabelText('Téléphone *'), '0612345678');
    await userEvent.click(screen.getByRole('checkbox'));
    await waitFor(() => expect(document.querySelector('.gf-btn').disabled).toBe(false), { timeout: 2000 });
    await userEvent.click(document.querySelector('.gf-btn'));
    return ctx;
  }
  const count = (calls, p) => calls.filter((c) => c.method === 'POST' && c.path === p).length;

  test('expired → retried once with a fresh challenge, then accepted', async () => {
    let n = 0;
    const { calls } = await send(() => (++n === 1 ? refusal('CHALLENGE_INVALID', 'expired') : { status: 201, body: { data: { requestId: 1, reference: 'R-1' } } }));
    await screen.findByText(/R-1/, {}, { timeout: 12000 });
    expect(count(calls, '/booking-requests')).toBe(2);
    // The challenge is re-fetched after each send: once on the first touch, once after each answer.
    expect(calls.filter((c) => c.path === '/booking-requests/challenge').length).toBeGreaterThanOrEqual(3);
    expect(calls.filter((c) => c.path === '/booking-requests').every((c) => c.body.nonce === 7 && c.body.challenge.salt === 's')).toBe(true);
  });

  test('refused again → not retried a third time', async () => {
    const { calls } = await send(() => refusal('CHALLENGE_INVALID', 'expired'));
    await screen.findByText('Refusé.', {}, { timeout: 12000 });
    expect(count(calls, '/booking-requests')).toBe(2);
  });

  test('missing → not retried', async () => {
    const { calls } = await send(() => refusal('CHALLENGE_INVALID', 'missing'));
    await screen.findByText('Refusé.', {}, { timeout: 12000 });
    expect(count(calls, '/booking-requests')).toBe(1);
  });
});
