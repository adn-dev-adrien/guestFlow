// specs/reservations/multi-property-stays.md rules 19, 37 — the caution of a composed stay is pending as soon as ONE occupied property's caution
// is unsaid (`pendingFacts` « caution »): the e-mails announce no caution at all, whichever property is the lead; none pending → the sum.
const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const reservationsController = require('../../../domains/reservations/controllers/reservationsController');
  const { buildContext } = require('../../../domains/emails/utils/emailContextBuilder');

  const { db } = fx;
  fx.install();
  db.prepare('UPDATE properties SET defaultCautionAmount = 500 WHERE id = 1').run();
  db.prepare('UPDATE properties SET defaultCautionAmount = 400 WHERE id = 2').run();
  const user = { email: 'admin@example.test' };

  function stay(slot, mode = null) {
    const res = fx.fakeRes();
    const composition = mode ? { ...fx.FULL.stayComposition, mode } : fx.FULL.stayComposition;
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(300 + slot), endDate: fx.inDays(302 + slot), stayComposition: composition }), user, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return db.prepare('SELECT * FROM reservations WHERE id = ?').get(res.body.id);
  }
  const caution = (row) => {
    const lead = db.prepare('SELECT * FROM properties WHERE id = ?').get(row.propertyId);
    return buildContext({ reservation: row, client: { firstName: 'Lina' }, property: lead, options: [], settings: {}, stayFacts: {}, lang: 'fr' });
  };
  const setPending = (id, value) => db.prepare('UPDATE properties SET pendingFacts = ? WHERE id = ?').run(value, id);

  for (const mode of [null, 'multi']) {
    test(`rule 19 — ${mode || 'privatization'}: a pending caution on any occupied property, lead or not, makes the stay's caution pending`, () => {
      const row = stay(mode ? 20 : 10, mode);
      const leadId = row.propertyId;
      const otherId = leadId === 1 ? 2 : 1;
      try {
        setPending(1, ''); setPending(2, '');
        assert.equal(caution(row).vars.cautionAmount, '900 €');
        setPending(otherId, 'caution');
        const { vars, flags } = caution(row);
        assert.equal(flags.cautionNotReceived, false, 'non-lead pending');
        assert.notEqual(vars.cautionAmount, '500 €');
        assert.notEqual(vars.cautionAmount, '400 €');
        assert.notEqual(vars.cautionAmount, '900 €');
        setPending(otherId, ''); setPending(leadId, 'caution');
        assert.equal(caution(row).flags.cautionNotReceived, false, 'lead pending');
      } finally { setPending(1, ''); setPending(2, ''); }
    });
  }
}
