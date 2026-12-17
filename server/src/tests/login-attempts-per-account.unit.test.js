const test = require('node:test');
const assert = require('node:assert/strict');

const authController = require('../domains/settings/controllers/authController');

// specs/hosting/hosting-h2-account-security.md rule 69: attempts per account (normalised e-mail) and hour, whatever the IP.
function setup(extra = {}) {
  let checked = 0;
  const users = {
    verifyCredentials: (email, pw) => { checked += 1; return pw === 'good' ? { id: 1, email, roles: ['admin'] } : null; },
    touchLastLogin() {},
    findById: () => ({ id: 1, roles: ['admin'] }),
  };
  const clock = { t: Date.UTC(2026, 11, 17, 10) };
  const c = authController.create(users, { now: () => new Date(clock.t), ...extra });
  const attempt = (email, password) => {
    const res = { code: 200, status(n) { this.code = n; return this; }, json(b) { this.body = b; return this; } };
    c.login({ body: { email, password }, session: {} }, res);
    return res;
  };
  return { attempt, clock, checks: () => checked };
}

test('after the limit the account is refused 401 without the password being checked', () => {
  const { attempt, checks } = setup({ loginAttemptsPerEmail: 3 });
  for (let i = 0; i < 3; i += 1) assert.equal(attempt('Lina@Exemple.fr', 'bad').code, 401);
  assert.equal(checks(), 3);
  const locked = attempt(' lina@exemple.fr ', 'good');
  assert.deepEqual([locked.code, locked.body.error], [401, 'INVALID_CREDENTIALS']);
  assert.equal(checks(), 3);
});

test('a right password clears the count; another account is unaffected; the hour lifts the lock', () => {
  const { attempt, clock } = setup({ loginAttemptsPerEmail: 3 });
  attempt('a@x.fr', 'bad'); attempt('a@x.fr', 'bad');
  assert.equal(attempt('a@x.fr', 'good').code, 200);
  for (let i = 0; i < 3; i += 1) attempt('a@x.fr', 'bad');
  assert.equal(attempt('b@x.fr', 'good').code, 200);
  assert.equal(attempt('a@x.fr', 'good').code, 401);
  clock.t += 61 * 60 * 1000;
  assert.equal(attempt('a@x.fr', 'good').code, 200);
});
