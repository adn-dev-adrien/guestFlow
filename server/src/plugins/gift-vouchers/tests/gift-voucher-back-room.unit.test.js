// specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 20 (G7) — the vertical budget of the voucher's back. Over 243 realistic backs (company mark × title × subtitle × message × contents)
// the validity is always printed, the contents keep at least their first line with the period, the validated mock's own configuration prints all three small lines in full, and what does not fit
// ends with an ellipsis instead of being dropped.
// The 243-back sweep lives in the three `gift-voucher-back-room.sweep-*.unit.test.js` suites (one company mark each, server-test-isolation rule 15);
// this file keeps the targeted backs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { FACTORS, backOf, pdf } = require('./backRoomFixtures');


test('the validated mock’s configuration (logo, a two-line title, « offert par Claire à Julien », a one-line message) prints the three small lines in full', async () => {
  const texts = await backOf({
    mark: 'logo', title: FACTORS.title[1], parties: ['Claire', 'Julien'], message: 'Bon anniversaire, profite bien !', options: [],
  });
  assert.ok(texts.includes('Votre bon comprend — Bain nordique\u00a0: 1 h en soirée · week-end'));
  assert.ok(texts.includes('Bon anniversaire, profite bien !'));
  assert.ok(texts.includes('Valable jusqu’au 27 mai 2028'));
});

test('a voucher with options lists them when the room allows, and ends the line with an ellipsis when it does not', async () => {
  const roomy = await backOf({
    mark: 'no logo', title: FACTORS.title[0], parties: [null, null], message: '', options: [{ label: 'Boisson chaude', qty: 1 }],
  });
  assert.ok(roomy.some((t) => /^Votre bon comprend — Bain nordique\u00a0: 1 h en soirée · week-end · Boisson chaude$/.test(t)));
  const crowded = await backOf({
    mark: 'logo', title: FACTORS.title[2], parties: FACTORS.parties[2], message: FACTORS.message[2], options: FACTORS.options[2],
  });
  assert.ok(crowded.some((t) => /^Votre bon comprend — /.test(t) && t.endsWith('…')), 'the contents are cut with an ellipsis');
});

test('the voucher draws its own sizes, smaller than the merchant card’s', () => {
  assert.ok(pdf.VOUCHER_BACK_LAYOUT.qrMm < pdf.BACK_LAYOUT.qrMm);
  assert.ok(pdf.VOUCHER_BACK_LAYOUT.pt.title < pdf.BACK_LAYOUT.pt.title);
  assert.ok(pdf.VOUCHER_BACK_LAYOUT.qrMm >= 16, 'a QR code a phone still reads');
});

// Round 4 B — with several lines the options are listed in order as far as they fit (the last line ends with an ellipsis); only a single line makes the first item's name give way.
test('a roomy back with six options lists those that fit, in order, the last line ending with an ellipsis; one line keeps the first item\'s detail and period', async () => {
  const roomy = await backOf({
    mark: 'no logo', title: FACTORS.title[0], parties: [null, null], message: '', options: FACTORS.options[2],
  });
  const at = roomy.findIndex((t) => /^Votre bon comprend — /.test(t));
  const listed = roomy.slice(at).join(' ');
  for (const n of [1, 2, 3, 4, 5]) assert.ok(listed.includes(`numéro ${n}`), `option ${n} is listed: ${listed}`);
  assert.ok(roomy[at + 1].endsWith('…') || roomy[at].endsWith('…') || roomy.slice(at, at + 4).some((t) => t.endsWith('…')), 'the cut ends with an ellipsis');
  const crowded = await backOf({
    mark: 'logo', title: FACTORS.title[2], parties: FACTORS.parties[2], message: FACTORS.message[2], options: FACTORS.options[2],
  });
  const one = crowded.filter((t) => /^Votre bon comprend — /.test(t));
  assert.equal(one.length, 1);
  assert.match(one[0], /\u00a0: 1 h en soirée · week-end/);
});
