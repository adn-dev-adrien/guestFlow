// specs/emails/guest-email-texts-made-simple.md rule 60 — the two installment mails that leave by themselves
// say so (their real sentence) and sit under « Avant l'arrivée », not « À la demande » / « Pendant le séjour ».
const test = require('node:test');
const assert = require('node:assert/strict');

const { templateWhen } = require('../domains/emails/utils/templateWhen');
const { momentOf } = require('../domains/emails/utils/emailTimeline');

const upcoming = { stableKey: 'installment_upcoming', anchor: 'installmentDueDate', dayOffset: -7 };
const overdue = { stableKey: 'installment_overdue', anchor: 'installmentDueDate', dayOffset: 3 };

test('rule 60: each installment mail reads its own sentence', () => {
  assert.equal(templateWhen(upcoming).label, '7 jours avant chaque échéance');
  assert.equal(templateWhen(overdue).label, '3 jours après une échéance impayée');
});

test('rule 60: both are filed « Avant l’arrivée »', () => {
  assert.equal(momentOf(upcoming).id, 'before');
  assert.equal(momentOf(overdue).id, 'before');
});
