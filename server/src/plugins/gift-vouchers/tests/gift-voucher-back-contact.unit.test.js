// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 18b — the company's phone and email, one line under « <company> · <town> · <department> », on the voucher's back and the
// merchant card's, in the PDF and on the website's back; one part alone when the other is missing, no line when both are.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const test = require('node:test');
const assert = require('node:assert/strict');
const PDFDocument = require('pdfkit');
const pdf = require('../voucherPdf');
const code = require('../code');
const { createCardBack } = require('../cardBack');

const COMPANY = {
  name: 'Domaine Solio', town: 'Satillieu', department: 'Ardèche', phone: '06 12 34 56 78', email: 'contact@domainesolio.com', website: 'https://domainesolio.com', logo: null,
};
const IDENTITY = 'Domaine Solio · Satillieu · Ardèche';

async function drawn(run) {
  const calls = [];
  const original = PDFDocument.prototype.text;
  PDFDocument.prototype.text = function recorded(...args) { calls.push({ text: String(args[0]), y: args[2] }); return original.apply(this, args); };
  try {
    await run();
  } finally {
    PDFDocument.prototype.text = original;
  }
  return calls;
}

const voucherBack = (company) => drawn(() => pdf.renderVoucherPdf({
  voucher: {
    number: 'BC-1', code: code.generate(), amountCents: 9000, senderName: 'Claire', recipientName: 'Julien', message: 'Bon anniversaire !', expiresOn: '2028-05-27', // date-literal-ok: a fixed expiry the card prints
    contents: JSON.stringify({
      kind: 'resource', title: 'Un bain nordique', resource: { id: 1, name: 'Bain nordique', band: 'evening', includedMinutes: 60, extraMinutes: 0, period: 'weekend' }, options: [], addOns: [],
    }),
  },
  front: null,
  company,
  origin: company.website,
  linkBase: 'bon-cadeau',
}));

const merchantBack = (company) => drawn(() => pdf.renderMerchantCardPdf({
  campaign: { slug: 'bain', title: 'Un bain nordique' }, front: null, company, origin: company.website, linkBase: 'bon-cadeau', fromCents: null,
}));

test('rule 18b — both PDF backs print « phone · email » right under the identity line', async () => {
  for (const [name, back] of [['voucher', voucherBack], ['merchant card', merchantBack]]) {
    const calls = await back(COMPANY);
    const identity = calls.find((c) => c.text === IDENTITY);
    const contact = calls.find((c) => c.text === '06 12 34 56 78 · contact@domainesolio.com');
    assert.ok(identity, `${name}: the identity is printed`);
    assert.ok(contact, `${name}: the contact is printed`);
    assert.ok(contact.y > identity.y, `${name}: the contact sits under the identity`);
  }
});

test('rule 18b — one part alone when the other is missing, no contact line when both are', async () => {
  const phoneOnly = await voucherBack({ ...COMPANY, email: '' });
  assert.ok(phoneOnly.some((c) => c.text === '06 12 34 56 78'));
  const emailOnly = await merchantBack({ ...COMPANY, phone: '  ' });
  assert.ok(emailOnly.some((c) => c.text === 'contact@domainesolio.com'));
  const none = await voucherBack({ ...COMPANY, phone: '', email: '' });
  assert.ok(none.some((c) => c.text === IDENTITY));
  assert.ok(!none.some((c) => /domainesolio\.com$|06 12/.test(c.text) && c.text !== IDENTITY), 'no contact line');
  assert.equal(pdf.contactOf({}), '');
});

test('rule 18b — the website\'s back receives the same contact line, and its layout the room it takes', async () => {
  const back = createCardBack({ company: async () => COMPANY, linkBase: () => 'bon-cadeau', baseContents: () => ({ ok: false }) });
  const offer = await back.offer();
  assert.equal(offer.identity, IDENTITY);
  assert.equal(offer.contact, '06 12 34 56 78 · contact@domainesolio.com');
  assert.equal(offer.design.layout.contactLineMm, 3.5);
  assert.equal(offer.design.voucherLayout.pt.contact, 7);
});
