// specs/reservations/domain-privatization.md rule 21 (loop r5, emails-r5-1) — every guest mail names a privatized stay « au domaine » in French and
// « the estate » in English, through the same article contraction as any property, in the subject, the body and the stay paragraphs alike.
process.env.DB_PATH = ':memory:';

const test = require('node:test');
const assert = require('node:assert/strict');
const { db, NO_ACOMPTE, fiche } = require('../../../tests/moneyLedgerFixture');
const { requirePlugins, applyPluginSchema } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const registry = require('../../sdk/registry');
  const { createContext } = require('../../sdk/createContext');
  const plugin = require('../index');
  const { buildContext } = require('../../../domains/emails/utils/emailContextBuilder');
  const { renderTemplate } = require('../../../domains/emails/utils/emailTemplateRenderer');

  const ID = 'domain-privatization';
  let stay;

  test.before(() => {
    applyPluginSchema(db, ID);
    registry.configure({ isActive: (id) => id === ID, allows: () => true });
    plugin.register(createContext(ID, { db, settingsModel: () => ({ get: () => '', set() {}, raw() {} }) }));
    stay = fiche(NO_ACOMPTE, 'direct', { adults: 6 });
    db.prepare('INSERT INTO privatizations (reservationId) VALUES (?)').run(stay.id);
    db.prepare('INSERT INTO privatization_properties (reservationId, propertyId, occupied, adults, children, babies) VALUES (?, ?, 1, 6, 0, 0)').run(stay.id, NO_ACOMPTE);
  });

  const context = (lang) => buildContext({
    // date-literal-ok: the stay name is the only thing read; nothing compares these dates with today
    reservation: { id: stay.id, startDate: '2027-05-01', endDate: '2027-05-03', adults: 6, propertyId: NO_ACOMPTE },
    client: { firstName: 'A' }, property: { id: NO_ACOMPTE, name: 'Sans acompte' }, options: [], settings: {}, stayFacts: {}, lang,
  });

  test('rule 21 — the stay is « au domaine » in French and « the estate » in English, in the variables', () => {
    const fr = context('fr').vars;
    assert.equal(fr.propertyWithArticle, 'au domaine');
    const en = context('en').vars;
    assert.equal(en.propertyWithArticle, 'the estate');
    assert.equal(en.propertyName, 'the estate');
  });

  test('rule 21 — no seeded subject or body says « séjour le domaine », and none names the lead property', () => {
    for (const lang of ['fr', 'en']) {
      const ctx = context(lang);
      for (const t of db.prepare('SELECT * FROM email_templates').all()) {
        const out = renderTemplate(lang === 'en' ? { subject: t.subjectEn, body: t.bodyEn } : t, ctx);
        const text = `${out.subject}\n${out.body || out.text || ''}`;
        assert.doesNotMatch(text, /(séjour|serez|à|Annulation de votre séjour) le domaine/, `${t.stableKey} ${lang}`);
        assert.doesNotMatch(text, /Sans acompte/, `${t.stableKey} ${lang} names the lead property`);
        if (lang === 'en') assert.doesNotMatch(text, /le domaine|au domaine/, `${t.stableKey} en speaks French`);
      }
    }
  });
}
