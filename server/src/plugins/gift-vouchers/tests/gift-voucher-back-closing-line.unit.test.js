// specs/gift-vouchers/gift-voucher-campaigns.md rule 67 (2026-12-25) — the closing step of the back of a voucher and of a merchant card is the plugin's `backClosingLine` setting,
// neutral by default; an instance that already sold or prepared something keeps the sentence its documents carry today (genericity-1, loop dec3).
process.env.DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const Database = require('better-sqlite3');
const pdf = require('../voucherPdf');
const settings = require('../settings');
const { MIGRATIONS } = require('../migrations');
const { createCardBack } = require('../cardBack');

const NEUTRAL = 'Savourez votre parenthèse';
const SOLIO = 'Savourez votre parenthèse en Ardèche';

test('the neutral sentence is the declared default and the only closing step of the shipped texts', () => {
  assert.equal(settings.DEFAULT_CLOSING_LINE, NEUTRAL);
  assert.equal(settings.DECLARED.find((d) => d.key === 'backClosingLine').default, NEUTRAL);
  assert.equal(pdf.BACK_TEXTS.steps[2], NEUTRAL);
  assert.equal(pdf.BACK_TEXTS.lodgingSteps[2], NEUTRAL);
  assert.doesNotMatch(JSON.stringify(pdf.BACK_TEXTS), /Ardèche/);
});

test('backTexts swaps only the third step, for a voucher of a session and of a stay; empty or blank keeps the neutral one', () => {
  const own = pdf.backTexts('Savourez votre parenthèse en Drôme');
  assert.equal(own.steps[2], 'Savourez votre parenthèse en Drôme');
  assert.equal(own.lodgingSteps[2], 'Savourez votre parenthèse en Drôme');
  assert.deepEqual(own.steps.slice(0, 2), pdf.BACK_TEXTS.steps.slice(0, 2));
  assert.equal(own.title, pdf.BACK_TEXTS.title);
  assert.equal(pdf.backTexts('   ').steps[2], NEUTRAL);
  assert.equal(pdf.backTexts(undefined), pdf.BACK_TEXTS);
});

test('the setting refuses a sentence over 80 characters and a non-string', () => {
  const check = settings.DECLARED.find((d) => d.key === 'backClosingLine').validate;
  assert.equal(check(''), null);
  assert.equal(check(SOLIO), null);
  assert.ok(check('x'.repeat(81)));
  assert.ok(check(12));
});

test('the website\'s card back carries the setting: design texts, a stay campaign\'s steps and an issued voucher\'s steps', async () => {
  const company = async () => ({ name: 'Riverside', town: 'Hutly', website: 'https://riverside.example', logo: null });
  const build = (closing) => createCardBack({
    company, linkBase: () => 'bon-cadeau', baseContents: () => ({ ok: false }), closingLine: () => closing,
  });
const voucher = { contents: JSON.stringify({ kind: 'lodging', title: 'Séjour' }), expiresOn: '2027-12-01', code: 'ABCDEFGHJKLM3NPC' }; // date-literal-ok: a fixed day, compared with nothing
  for (const [closing, expected] of [['', NEUTRAL], [SOLIO, SOLIO]]) {
    const back = build(closing);
    assert.equal((await back.offer()).design.texts.steps[2], expected);
    assert.equal(back.campaign({ kind: 'lodging', validityMonths: 12 }, {}).steps[2], expected);
    assert.equal((await back.voucher(voucher, 'ABCD-EFGH-JKLM-3NPC')).steps[2], expected);
  }
});

test('the PDF back prints the company\'s closing sentence, the neutral one without it', async () => {
  const PDFDocument = require('pdfkit');
  const original = PDFDocument.prototype.text;
  const render = async (closingLine) => {
    const texts = [];
    PDFDocument.prototype.text = function recorded(...args) { texts.push(String(args[0])); return original.apply(this, args); };
    try {
      await pdf.renderVoucherPdf({
        voucher: {
          number: 'BC-1', code: 'ABCDEFGHJKLM3NPC',
          contents: JSON.stringify({ kind: 'lodging', title: 'Séjour' }), expiresOn: '2027-12-01', senderName: '', recipientName: '', message: '', // date-literal-ok: a fixed day, compared with nothing
        },
        front: null,
        company: { name: 'Riverside', town: 'Hutly', website: 'https://riverside.example', logo: null, closingLine },
        origin: 'https://riverside.example',
        linkBase: 'bon-cadeau',
      }, { qr: () => [[true]] });
    } finally {
      PDFDocument.prototype.text = original;
    }
    return texts.join('\n');
  };
  assert.match(await render(undefined), new RegExp(`${NEUTRAL}(?! en)`));
  assert.match(await render(SOLIO), /Savourez votre parenthèse en Ardèche/);
});

function migrated({ orders = 0, campaigns = [] } = {}) {
  const db = new Database(':memory:');
  db.exec("CREATE TABLE plugin_settings (plugin_id TEXT NOT NULL, key TEXT NOT NULL, value TEXT, updated_at TEXT NOT NULL DEFAULT (datetime('now')), PRIMARY KEY (plugin_id, key))");
  const first = MIGRATIONS[0];
  first.up(db);
  campaigns.forEach((c) => db.prepare("INSERT INTO gift_voucher_campaigns (name, title, kind, state, slug, validityMonths, minAmountCents, maxAmountCents, ideas, vatRatePercent, createdAt, updatedAt) VALUES (?, ?, 'resource', ?, ?, 12, 1000, 50000, '[]', 10, 'x', 'x')").run(c.name, c.name, c.state, c.slug));
  for (let i = 0; i < orders; i += 1) db.prepare("INSERT INTO gift_voucher_orders (amountCents, source, createdAt) VALUES (5000, 'manual', 'x')").run();
  return db;
}
const closingMigration = MIGRATIONS.find((m) => m.name === 'gift_voucher_back_closing_line_v1');
const stored = (db) => (db.prepare("SELECT value FROM plugin_settings WHERE plugin_id = 'gift-vouchers' AND key = 'backClosingLine'").get() || {}).value;

test('boot step: a fresh install (only the seeded draft stay campaign) stores nothing, so it prints the neutral sentence', () => {
  const db = migrated();
  closingMigration.up(db);
  assert.equal(stored(db), undefined);
});

test('boot step: an instance that already has vouchers or a campaign of its own keeps « … en Ardèche » in its documents', () => {
  const withOrder = migrated({ orders: 1 });
  closingMigration.up(withOrder);
  assert.equal(stored(withOrder), SOLIO);
  const withCampaign = migrated({ campaigns: [{ name: 'Bain', state: 'draft', slug: 'bain' }] });
  closingMigration.up(withCampaign);
  assert.equal(stored(withCampaign), SOLIO);
  const onSale = migrated({ campaigns: [] });
  onSale.prepare("UPDATE gift_voucher_campaigns SET state = 'on_sale'").run();
  closingMigration.up(onSale);
  assert.equal(stored(onSale), SOLIO);
});

test('boot step: an operator\'s own sentence already stored is never overwritten', () => {
  const db = migrated({ orders: 1 });
  db.prepare("INSERT INTO plugin_settings (plugin_id, key, value) VALUES ('gift-vouchers', 'backClosingLine', 'Savourez votre parenthèse en Drôme')").run();
  closingMigration.up(db);
  assert.equal(stored(db), 'Savourez votre parenthèse en Drôme');
});
