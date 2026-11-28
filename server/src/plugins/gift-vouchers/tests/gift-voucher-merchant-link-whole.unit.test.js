// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 19 (loop R11, 2026-11-28) — the printed offer link of the merchant card is the fallback of a phone that cannot scan: a long one
// takes two lines and is printed whole, never cut with « … ».
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const PDFDocument = require('pdfkit');
const { requirePlugins } = require('../../sdk/testing');

if (!requirePlugins(['gift-vouchers'])) return;

const pdf = require('../voucherPdf');
const { picture } = require('./visualFixtures');

const company = {
  name: 'Domaine Solio', town: 'Saint-Cirq-Lapopie', department: 'Lot', website: 'https://www.domaine-de-solio-ardeche.fr', logo: null,
};

async function textsOf(run) {
  const texts = [];
  const original = PDFDocument.prototype.text;
  PDFDocument.prototype.text = function recordedText(...args) {
    texts.push(String(args[0]));
    return original.apply(this, args);
  };
  try {
    await run();
    return texts;
  } finally {
    PDFDocument.prototype.text = original;
  }
}

test('rule 19 — a 97-character offer link prints whole on the merchant back, over two lines, with no ellipsis', async () => {
  const front = await picture(1240, 1748);
  const slug = 'une-heure-de-bain-nordique-en-soiree-week-end';
  const link = `www.domaine-de-solio-ardeche.fr/bons-cadeaux/offrir/${slug}`;
  assert.equal(link.length, 97);
  const texts = await textsOf(() => pdf.renderMerchantCardPdf({
    campaign: { slug, validityMonths: 12, frontPricePosition: 'none' }, front, company, origin: 'https://www.domaine-de-solio-ardeche.fr', linkBase: 'bons-cadeaux',
  }));
  assert.equal(texts.some((t) => t.includes('…')), false, `no ellipsis: ${texts.filter((t) => t.includes('…'))}`);
  const printed = texts.filter((t) => link.includes(t) && t.length > 10);
  assert.equal(printed.join(''), link, 'the whole link, in pieces');
});
