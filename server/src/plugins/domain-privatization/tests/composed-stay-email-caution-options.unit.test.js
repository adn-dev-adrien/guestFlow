// specs/reservations/composed-stay-guest-lifecycle.md rules 6, 8, 9, 10 — the e-mails of a composed stay: the caution announced is the stay's sum (not the lead's default), each article
// of « Option(s) réservée(s) » is listed once and the privatization fee never, in French and in English, and a multi stay reads « à La Granja et Estiva », a privatization « au domaine ».
// A one-property stay is unchanged.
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
  let slot = 0;

  function stay(mode = null) {
    slot += 10;
    const res = fx.fakeRes();
    const composition = mode ? { ...fx.FULL.stayComposition, mode } : fx.FULL.stayComposition;
    reservationsController.create({ body: fx.body({ startDate: fx.inDays(300 + slot), endDate: fx.inDays(302 + slot), stayComposition: composition }), user, query: {} }, res);
    assert.equal(res.statusCode, 200, JSON.stringify(res.body));
    return db.prepare('SELECT * FROM reservations WHERE id = ?').get(res.body.id);
  }
  const lead = (row) => db.prepare('SELECT * FROM properties WHERE id = ?').get(row.propertyId);
  const built = (row, over = {}) => buildContext({
    reservation: row, client: { firstName: 'Lina' }, property: lead(row), options: [], settings: {}, stayFacts: {}, lang: 'fr', ...over,
  });
  const context = (row, over = {}) => built(row, over).vars;

  const MENAGE = { optionId: 1, title: 'Ménage', titleEn: 'Cleaning', autoOptionType: null };
  const EARLY = { optionId: 3, title: 'Arrivée anticipée', titleEn: 'Early arrival', autoOptionType: 'early_check_in' };
  const FEE = { optionId: 4, title: 'Forfait privatisation', titleEn: null, autoOptionType: 'privatization_fee' };

  test('rule 6 — a composed stay announces the sum of its properties\' cautions, not the lead\'s; received, the frozen amount', () => {
    const row = stay();
    assert.equal(context(row).cautionAmount, '900 €', '500 + 400');
    assert.equal(context({ ...row, cautionReceived: 1, cautionAmount: 700 }).cautionAmount, '700 €');
    assert.equal(context(row, { lang: 'en' }).cautionAmount, '€900');
  });

  test('rule 6 — a one-property stay announces its property\'s caution', () => {
    const row = db.prepare("SELECT * FROM reservations WHERE kind = 'reservation' AND id NOT IN (SELECT reservationId FROM privatizations) LIMIT 1").get()
      || { id: 9999, propertyId: 1, startDate: fx.inDays(20), endDate: fx.inDays(22), adults: 2, platform: 'direct' };
    assert.equal(context({ ...row, id: 9999, cautionReceived: 0 }).cautionAmount, '500 €');
  });

  for (const lang of ['fr', 'en']) {
    test(`rules 8, 9 — « Option(s) réservée(s) » (${lang}) lists each article once and never the privatization fee`, () => {
      const row = stay();
      const options = [MENAGE, { ...MENAGE, optionId: 1 }, EARLY, FEE];
      const sequence = buildContext({ reservation: row, client: { firstName: 'Lina' }, property: lead(row), options, settings: {}, stayFacts: {}, lang }).vars;
      const expected = lang === 'en' ? 'Early arrival, Cleaning' : 'Arrivée anticipée, Ménage';
      assert.deepEqual(sequence.reservedOptionsLabel.split(', ').sort(), expected.split(', ').sort());
      assert.deepEqual(sequence.reservedOptionsList.split(', ').sort(), ['Arrivée anticipée', 'Ménage'].map((title, i) => (lang === 'en' ? ['Early arrival', 'Cleaning'][i] : title)).sort());
      assert.equal(sequence.optionsList.includes('privatisation'), false);
      assert.equal(sequence.reservedOptionsLabel.includes('privatisation'), false);
    });
  }

  test('rule 9 — a stay that only holds the fee lists no option at all', () => {
    const { vars, flags } = built(stay(), { options: [FEE] });
    assert.equal(flags.hasReservedOptions, false);
    assert.equal(flags.hasOptions, false);
    assert.equal(flags.hasReservedOptionsLabel, false);
    assert.equal(vars.reservedOptionsList, '');
  });

  test('rule 8 — a one-property stay still lists its options, one title once', () => {
    const vars = context({ id: 9998, propertyId: 1, startDate: fx.inDays(20), endDate: fx.inDays(22), adults: 2, platform: 'direct' }, { options: [MENAGE, EARLY] });
    assert.equal(vars.reservedOptionsLabel, 'Ménage, Arrivée anticipée');
  });

  test('rule 10 — a multi stay reads « à La Granja et Estiva »; a privatization « au domaine » / « the estate »; a lodging its own article', () => {
    const multi = context(stay('multi'));
    assert.match(multi.propertyWithArticle, /^à (Estiva et Granja|Granja et Estiva)$/);
    assert.doesNotMatch(multi.propertyWithArticle, /^au /);
    assert.equal(context(stay()).propertyWithArticle, 'au domaine');
    assert.equal(context(stay(), { lang: 'en' }).propertyWithArticle, 'the estate');
    assert.equal(context({ id: 9997, propertyId: 1, startDate: fx.inDays(20), endDate: fx.inDays(22), adults: 2, platform: 'direct' }).propertyWithArticle, 'au Estiva', 'a plain property keeps its own article (here the default one)');
  });
}
