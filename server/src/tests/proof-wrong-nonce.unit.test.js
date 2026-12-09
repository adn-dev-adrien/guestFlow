// specs/tech/server-test-isolation.md rule 26 (a) — a wrong proof-of-work nonce is searched, never written: a fixed string passes the challenge
// one time in 2^difficulty. `wrongNonce` must be refused for every salt, at the difficulties the suites use.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const pow = require('../utils/proofOfWork');
const fx = require('../plugins/gift-vouchers/tests/giftVoucherFixtures');

const SECRET = 'wrong-nonce-secret';
const IP = '10.0.0.1';

test('rule 26: wrongNonce fails the challenge for 300 salts at difficulty 4, where a fixed string passes about 1 time in 16', () => {
  let fixedPasses = 0;
  for (let i = 0; i < 300; i += 1) {
    const challenge = pow.issue({ secret: SECRET, ipKey: pow.ipKeyOf(IP), difficulty: 4, now: Date.now() - 5000 });
    const bits = (nonce) => pow.leadingZeroBits(crypto.createHash('sha256').update(challenge.salt + nonce).digest());
    assert.ok(bits(fx.wrongNonce(challenge)) < challenge.difficulty, `salt ${challenge.salt}`);
    if (bits('wrong') >= challenge.difficulty) fixedPasses += 1;
  }
  assert.ok(fixedPasses > 0, 'the fixed string the suites used to send is a valid proof for some salts: that was the flake');
});

test('rule 26: the nonce wrongNonce returns is refused by verify, whatever the salt', () => {
  for (let i = 0; i < 100; i += 1) {
    const challenge = pow.issue({ secret: SECRET, ipKey: pow.ipKeyOf(IP), difficulty: 6, now: Date.now() - 5000 });
    const verdict = pow.verify({ secret: SECRET, challenge, nonce: fx.wrongNonce(challenge), ipKey: pow.ipKeyOf(IP), now: Date.now() });
    assert.equal(verdict.ok, false);
    assert.equal(verdict.reason, 'wrong');
  }
});
