// specs/reservations/composed-stay-shared-options.md rules 1, 2, 7, 10 — the catalogue flag and its one-shot seed, the categories the form reads, a line sold for the whole stay stored
// stay-wide (property lines kept as sold), refused on a one-property fiche, and put back by the included-service guard.

const test = require('node:test');
const assert = require('node:assert/strict');
const { requirePlugins } = require('../../sdk/testing');

if (requirePlugins(['domain-privatization'])) {
  const fx = require('./saveFixture');
  const devisModel = require('../../../domains/devis/models/devisModel');
  const optionsModel = require('../../../domains/catalogue/models/optionsModel');
  const { seedStayWideOptions, stayWideCategoriesOf } = require('../../../domains/reservations/utils/stayWideOptions');
  const { carriedIncludedServicesToRestore } = require('../../../domains/reservations/utils/composedIncludedServices');
  const { lineInputRefusal } = require('../../../domains/pricing/utils/lineInputBounds');

  const { db } = fx;
  fx.install();

  const [ESTIVA, GRANJA] = [1, 2];
  const addOption = (title, extra = {}) => {
    const columns = { title, priceType: 'per_person', price: 5, ...extra };
    const id = Number(db.prepare(`INSERT INTO options (${Object.keys(columns).join(', ')}) VALUES (${Object.keys(columns).map(() => '?').join(', ')})`).run(...Object.values(columns)).lastInsertRowid);
    db.prepare('INSERT INTO property_options (propertyId, optionId) VALUES (?, ?), (?, ?)').run(ESTIVA, id, GRANJA, id);
    return id;
  };

  test('rule 2 — the seed ticks Boissons, Animations, Restauration (case and accents ignored), early arrival, late departure and the insurance, nothing else', () => {
    const ids = {
      drink: addOption('Bière', { category: 'boissons' }),
      activity: addOption('Visite', { category: 'ANIMATIONS' }),
      food: addOption('Repas', { category: ' Restauration ' }),
      early: addOption('Arrivée anticipée', { autoOptionType: 'early_check_in' }),
      late: addOption('Départ tardif', { autoOptionType: 'late_check_out' }),
      insurance: addOption('Assurance', { isCancellationInsurance: 1 }),
      plain: addOption('Bois', { category: 'Chauffage' }),
      accent: addOption('Épicerie', { category: 'Éléments' }),
    };
    seedStayWideOptions(db);
    const flag = (id) => Number(db.prepare('SELECT stayWide FROM options WHERE id = ?').get(id).stayWide);
    assert.deepEqual(['drink', 'activity', 'food', 'early', 'late', 'insurance', 'plain', 'accent'].map((k) => flag(ids[k])), [1, 1, 1, 1, 1, 1, 0, 0]);
  });

  test('rule 2 — recorded once at boot, so an option the operator unticks stays unticked', () => {
    assert.ok(db.prepare("SELECT 1 FROM migrations WHERE name = 'option_stay_wide_v1'").get());
  });

  test('rules 1, 2 — the flag is written and read by the options model; the categories holding a stay-wide option are the server\'s', () => {
    const id = optionsModel.create({ title: 'Cidre', priceType: 'per_stay', price: 4, category: 'Apéritifs', stayWide: true, propertyIds: [ESTIVA] }).id;
    assert.equal(Number(optionsModel.get(id).stayWide), 1);
    assert.ok(stayWideCategoriesOf(optionsModel.list()).includes('Apéritifs'));
    optionsModel.update(id, { stayWide: false });
    assert.equal(Number(optionsModel.get(id).stayWide), 0);
    assert.equal(stayWideCategoriesOf(optionsModel.list()).includes('Apéritifs'), false);
    optionsModel.update(id, { title: 'Cidre brut' });
    assert.equal(Number(optionsModel.get(id).stayWide), 0, 'a save that does not send the flag keeps it');
  });

  test('rule 3 — a new line of a stay-wide article is stored stay-wide (no property), and a stored property line of it stays on its property (rule 10)', () => {
    const beer = addOption('Bière blonde', { stayWide: 1 });
    const created = devisModel.create(fx.body({
      startDate: fx.inDays(120),
      endDate: fx.inDays(122),
      stayComposition: { ...fx.FULL.stayComposition, mode: 'multi' },
      selectedOptions: [{ optionId: beer, quantity: 1, stayWide: true }, { optionId: beer, quantity: 1, propertyId: GRANJA }],
    }));
    assert.ok(created.ok, JSON.stringify(created));
    const rows = db.prepare('SELECT propertyId, stayWide FROM reservation_options WHERE reservationId = ? AND optionId = ? ORDER BY stayWide').all(created.data.id, beer);
    assert.deepEqual(rows, [{ propertyId: GRANJA, stayWide: 0 }, { propertyId: null, stayWide: 1 }]);
    const again = devisModel.update(created.data.id, { ...fx.body({
      startDate: fx.inDays(120), endDate: fx.inDays(122), stayComposition: { ...fx.FULL.stayComposition, mode: 'multi' },
      selectedOptions: [{ optionId: beer, quantity: 1, stayWide: true }, { optionId: beer, quantity: 1, propertyId: GRANJA }],
    }), id: created.data.id });
    assert.ok(again.ok, JSON.stringify(again));
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservation_options WHERE reservationId = ? AND optionId = ?').get(created.data.id, beer).n, 2, 'the replay keeps both lines');
  });

  test('rule 3 — a server-side re-save of a stored composed stay (no composition in the body) keeps its stay-wide lines', () => {
    const beer = addOption('Bière ambrée', { stayWide: 1 });
    const created = devisModel.create(fx.body({
      startDate: fx.inDays(130), endDate: fx.inDays(132), stayComposition: { ...fx.FULL.stayComposition, mode: 'multi' },
      selectedOptions: [{ optionId: beer, quantity: 1, stayWide: true }],
    }));
    assert.ok(created.ok, JSON.stringify(created));
    const stored = db.prepare('SELECT * FROM reservations WHERE id = ?').get(created.data.id);
    assert.equal(lineInputRefusal({ options: [{ optionId: beer, quantity: 1, stayWide: true }] }, {}, stored), null);
  });

  test('rule 3 — a line for the whole stay is refused on a fiche that is not composed', () => {
    const refusal = lineInputRefusal({ options: [{ optionId: 1, quantity: 1, stayWide: true }] });
    assert.equal(refusal.code, 'OPTION_STAY_WIDE');
    assert.equal(lineInputRefusal({ options: [{ optionId: 1, quantity: 1, stayWide: true }], stayComposition: { plugin: fx.ID } }), null);
  });

  test('rule 7 — the guard puts a stay-wide line back when an included property marks it « offerte », never offered', () => {
    const defaults = { listForProperty: (propertyId) => (propertyId === ESTIVA ? [{ optionId: 7, offered: 1 }] : []) };
    const restore = (submittedLines) => carriedIncludedServicesToRestore({
      leadPropertyId: ESTIVA, carriedLines: [{ optionId: 7, stayWide: 1 }, { optionId: 8, stayWide: 1 }], submittedLines, defaultsModel: defaults, includedPropertyIds: [ESTIVA, GRANJA],
    });
    assert.deepEqual(restore([]), [{ optionId: 7, stayWide: true }], 'only the article a property includes');
    assert.deepEqual(restore([{ optionId: 7, stayWide: true }]), []);
    const privatized = carriedIncludedServicesToRestore({
      leadPropertyId: ESTIVA, carriedLines: [{ optionId: 7, stayWide: 1 }], submittedLines: [], defaultsModel: defaults, includedPropertyIds: [GRANJA],
    });
    assert.deepEqual(privatized, [], 'the property that includes it is not in the stay');
  });
}
