// specs/platforms/airbnb-mail-intake.md rule 22 (amended 2026-12-22) — a DKIM pass signed by a subdomain of the
// sender's domain is the sender's own (DMARC relaxed alignment): Airbnb signs as `automated.airbnb.com`.
const test = require('node:test');
const assert = require('node:assert/strict');

const { verifyDkim } = require('../plugins/sdk/mailAuthentication');

// The header Gmail wrote on the Airbnb mails of December 2026 (signature value elided).
const AIRBNB = 'Authentication-Results: mx.google.com; dkim=pass\r\n header.i=@automated.airbnb.com header.s=s1 header.b=abc; spf=pass\r\n'
  + ' (google.com: domain of bounces+1-contact=domainesolio.com@em5923.automated.airbnb.com designates 50.31.32.8 as permitted sender)\r\n'
  + ' smtp.mailfrom="bounces+1-contact=domainesolio.com@em5923.automated.airbnb.com";\r\n dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=airbnb.com\r\n';
const OPTS = { domains: 'airbnb.com', trustedAuthservId: 'mx.google.com' };

test('the real Airbnb mail, signed by automated.airbnb.com, is verified', () => {
  assert.deepEqual(verifyDkim(AIRBNB, OPTS), { ok: true, reason: 'dkim-pass', signers: ['automated.airbnb.com'] });
  assert.equal(verifyDkim('Authentication-Results: mx.google.com; dkim=pass header.d=Mail.AIRBNB.com\r\n', OPTS).ok, true);
});

test('only a true subdomain aligns: a look-alike or a parent domain does not', () => {
  for (const d of ['notairbnb.com', 'airbnb.com.attacker.tld', 'xairbnb.com', 'com']) {
    assert.deepEqual(verifyDkim(`Authentication-Results: mx.google.com; dkim=pass header.d=${d}\r\n`, OPTS), { ok: false, reason: 'dkim-domain-mismatch', signers: [d] }, d);
  }
  assert.equal(verifyDkim('Authentication-Results: mx.google.com; dkim=pass header.d=airbnb.com\r\n', { ...OPTS, domains: 'automated.airbnb.com' }).ok, false);
  assert.deepEqual(verifyDkim('Authentication-Results: mx.google.com; dkim=pass header.d=attacker.com\r\n', { ...OPTS, domains: 'com' }), { ok: false, reason: 'no-domain', signers: [] });
});
