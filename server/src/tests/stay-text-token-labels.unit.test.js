// specs/settings/settings-rationalization.md rule 41 — no internal key on the E-mails texts page: every token of a stay text has its French label.
const test = require('node:test');
const assert = require('node:assert/strict');

const { CATALOGUE } = require('../domains/reservations/utils/stayTextCatalogue');
const { STAY_TOKEN_LABELS } = require('../domains/emails/utils/templateTokens');

test('rule 41: each token of the stay-text catalogue has a French label', () => {
  const unlabelled = CATALOGUE.flatMap((entry) => entry.tokens || []).filter((name) => !STAY_TOKEN_LABELS[name]);
  assert.deepEqual([...new Set(unlabelled)], []);
});
