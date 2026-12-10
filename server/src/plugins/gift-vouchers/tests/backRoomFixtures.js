// Shared fixture of the voucher back-room suites (specs/gift-vouchers/gift-voucher-week-weekend-and-print.md rule 20, G7): the five factors of a
// realistic back (company mark × title × parties × message × contents), the texts a rendered back prints, and the sweep that judges a set of backs.
// Not a test file. The sweep is split by company mark over three suites so that no file runs past the per-file cap of the suite on a loaded runner
// (server-test-isolation rule 15): one process renders 81 backs, not 243.
process.env.DB_PATH = ':memory:';
process.env.TZ = 'Europe/Paris';
const PDFDocument = require('pdfkit');
const sharp = require('sharp');
const pdf = require('../voucherPdf');
const code = require('../code');

const FACTORS = {
  mark: ['no logo', 'logo', 'long name, no logo'],
  title: ['Un bain nordique', 'Une heure de bain nordique en soirée · week-end', 'Une longue parenthèse nordique d’exception pour deux, au cœur des Cévennes ardéchoises, hors du temps'],
  parties: [[null, null], ['Claire', 'Julien'], ['Jean-Baptiste et Anne-Sophie de la Roche-Guyon', 'Marie-Charlotte Durand-Delacroix de Saint-Martin']],
  message: ['', 'Bon anniversaire, profite bien !', 'Joyeux anniversaire ma chérie, que cette parenthèse te fasse le plus grand bien, nous t’aimons très fort, à très vite, et à l’année prochaine pour le prochain'],
  options: [[], [{ label: 'Boisson chaude', qty: 1 }], [1, 2, 3, 4, 5, 6].map((n) => ({ label: `Un panier du terroir numéro ${n}`, qty: n }))],
};

const contentsOf = (title, options, name) => JSON.stringify({
  kind: 'resource',
  title,
  resource: { id: 1, name, band: 'evening', includedMinutes: 60, extraMinutes: 0, period: 'weekend' },
  options: options.map((o) => ({ articleRef: 'option:1', label: o.label, qty: o.qty })),
  addOns: [],
});

let logo;
/** The logo every back with a mark prints, rendered once per process. */
async function logoPng() {
  if (!logo) logo = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="200"><text x="300" y="150" font-size="120" text-anchor="middle">SOLIO</text></svg>')).png().toBuffer();
  return logo;
}

async function backOf({ mark, title, parties, message, options }) {
  const texts = [];
  const original = PDFDocument.prototype.text;
  PDFDocument.prototype.text = function recorded(...args) { texts.push(String(args[0])); return original.apply(this, args); };
  try {
    await pdf.renderVoucherPdf({
      voucher: {
        number: 'BC-1', code: code.generate(), amountCents: 9000, senderName: parties[0], recipientName: parties[1], message, expiresOn: '2028-05-27', // date-literal-ok: a fixed expiry the card prints
        contents: contentsOf(title, options, 'Bain nordique'),
      },
      front: null,
      company: {
        name: mark === 'long name, no logo' ? 'Domaine des Hautes Terres de la Montagne Ardéchoise et de ses Sources Chaudes' : 'Domaine Solio',
        town: 'Satillieu',
        department: 'Ardèche',
        website: 'https://domainesolio.com',
        logo: mark === 'logo' ? await logoPng() : null,
      },
      origin: 'https://domainesolio.com',
      linkBase: 'bon-cadeau',
    });
  } finally {
    PDFDocument.prototype.text = original;
  }
  return texts;
}

const combos = Object.entries(FACTORS).reduce((all, [key, values]) => all.flatMap((one) => values.map((value) => ({ ...one, [key]: value }))), [{}]);


/** The backs of one company mark (81 of the 243), judged: what the sweep found missing, by family. */
async function sweep(mark) {
  const chosen = combos.filter((combo) => combo.mark === mark);
  const missing = { validity: [], contents: [], period: [], message: [] };
  for (const combo of chosen) {
    const texts = await backOf(combo);
    const label = `${combo.mark} | ${combo.title.slice(0, 20)} | ${(combo.parties[0] || '-').slice(0, 8)} | msg ${combo.message.length} | options ${combo.options.length}`;
    if (!texts.some((t) => /^Valable jusqu’au 27 mai 2028$/.test(t))) missing.validity.push(label);
    const contents = texts.find((t) => /^Votre bon comprend — /.test(t));
    if (!contents) missing.contents.push(label);
    else if (!/\u00a0: 1 h en soirée · week-end/.test(contents)) missing.period.push(`${label} → ${contents}`);
    if (combo.message && !texts.some((t) => combo.message.startsWith(t.replace(/…$/, '').slice(0, 12)) && t.length > 5 && combo.message.includes(t.replace(/…$/, '').split(' ')[0]))) missing.message.push(label);
  }
  return { count: chosen.length, missing };
}

module.exports = { FACTORS, contentsOf, backOf, combos, sweep, pdf };
