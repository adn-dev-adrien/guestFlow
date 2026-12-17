/**
 * Devis PDF renderer — pure presentation. Takes an enriched devis (`full`, incl. property/client/options/
 * resources/nights) + app `settings` and returns the PDF as a Buffer. No DB access. Extracted verbatim
 * from the former routes/devis.js GET /:id/pdf so the output is byte-identical.
 */

const { todayIso: localTodayIso } = require('../../../shared/localDate');
const { bookingDayOf } = require('../../settings/utils/vatRegime');
const { vatByRateOf, vatByRateOfSingleRate } = require('../../pricing/utils/vatRecap');
const { computeValidUntil } = require('../../pricing/utils/devisValidity');
const fs = require("fs");
const PDFDocument = require("pdfkit");
const {
  roundMoney, formatDateFR, formatDateLocalised, formatCurrency, isLineOffered,
  resolveExtraGuestPdfRow, timeToDecimalHour, formatHoursLabel, diffDays, formatDate,
} = require("../../pricing/utils/devisHelpers");
const { labels } = require("./devisPdfLabels");
const { priceDetailText } = require("../../../shared/priceDetailText");
const { isDirectChannel } = require("../../catalogue/utils/platformNameFormat");
const { referenceNumberOf, buildReference } = require("../../pricing/utils/transferReference");
const { netFirst } = require("../../pricing/utils/pricing/vat");
const { unitFromTotal } = require("../../pricing/utils/pricing/touristTax");
const { readableLogo } = require("../../settings/utils/logoImage");
const { DEFAULT_RATE: DEFAULT_VAT_RATE } = require("../../finance/models/vatRegimeModel");
const { roundMoneyStrict } = require('../../../shared/money');
const { stayDiscountOf } = require('../../pricing/utils/stayDiscountInput');

// specs/design-system/ui-review-2026-10-19-operations.md rule 17 — the « Maison » tokens of client/src/theme.js:
// fir green, ink, warm paper, honey and the success soft fill. No navy left.
const PDF_PALETTE = Object.freeze({
  brand: '#2F5D46',
  ink: '#27251F',
  muted: '#6E6A5E',
  paper: '#F6F3EC',
  rule: '#DDD6C8',
  offered: '#3E7D54',
  offeredSoft: '#E6EFE7',
  honey: '#F6EDD7',
});

const { FACES, registerFaces } = require('./pdfFonts');

// Which glyphs each embedded face can draw, read once from the fonts themselves.
let faceCoverage;
function coverage() {
  if (faceCoverage !== undefined) return faceCoverage;
  try {
    const fontkit = require('fontkit');
    faceCoverage = Object.fromEntries(Object.entries(FACES)
      .filter(([, f]) => fs.existsSync(f.file))
      .map(([role, f]) => [role, { name: f.name, font: fontkit.openSync(f.file) }]));
  } catch {
    faceCoverage = {};
  }
  return faceCoverage;
}

// Whether a code point is drawable by the embedded face of `role` (rule 28).
function faceHasGlyph(role, codePoint) {
  const face = coverage()[role];
  return Boolean(face && face.font.hasGlyphForCodePoint(codePoint));
}

/**
 * A serif text cut into runs, given the names the document registered for the serif and the sans
 * bold (`registerFaces`): the serif draws every glyph it has, the embedded sans bold the few it
 * lacks (« Ŧ », « Ĳ », some Cyrillic of minority languages). A glyph neither face has (CJK, Arabic,
 * Hebrew, Thai, emoji) stays in the run it sits in and prints as that face's empty box — the rest of
 * the line is kept (rule 29). Whitespace stays with the run it sits in. Pure (reads the font files once).
 */
function serifRuns(text, { serif = FACES.serif.name, bold = FACES.bold.name } = {}) {
  // Without coverage (fontkit unreadable) every glyph stays in the serif registered (rule 28).
  const faceOf = (ch) => {
    if (/\s/.test(ch)) return null;
    const cp = ch.codePointAt(0);
    if (faceHasGlyph('serif', cp)) return serif;
    if (bold === FACES.bold.name && faceHasGlyph('bold', cp)) return bold;
    return null;
  };
  const runs = [];
  for (const ch of String(text || '')) {
    const face = faceOf(ch);
    const last = runs[runs.length - 1];
    if (last && (face === null || face === last.font)) last.text += ch;
    else runs.push({ font: face || serif, text: ch });
  }
  return runs;
}

// specs/design-system/ui-review-2026-10-19-operations.md rule 46 — a character with no visible form that the body
// face cannot draw never reaches the page: pasted text carries direction marks (« ‪+33 6…‬ » from a
// phone's contacts), joiners, a Windows « \r » or a tab, and each printed as the empty box of the
// face. A line separator or a carriage return becomes a line break, a space the face lacks becomes a
// plain space, an invisible format or control character is dropped. Everything the face draws, and
// every visible character it lacks (rule 29), is left as typed.
function printableText(text) {
  return String(text)
    .replace(/\r\n?|[\u2028\u2029]/g, '\n')
    .replace(/[^ \n\P{White_Space}]|[^\n\P{Cc}]|\p{Cf}/gu, (ch) => {
      if (!/\p{Cc}/u.test(ch) && faceHasGlyph('regular', ch.codePointAt(0))) return ch;
      return /\s/u.test(ch) ? ' ' : '';
    });
}

// Every string of the devis and the settings, made printable (rule 46) before anything is measured.
function printable(value) {
  if (typeof value === 'string') return printableText(value);
  if (Array.isArray(value)) return value.map(printable);
  if (value && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, printable(v)]));
  }
  return value;
}

// specs/design-system/ui-review-2026-10-19-operations.md rule 47 — a quantity prints rounded to the cent, with the
// decimal mark of the document's language: a third of a unit read « 0.3333333333333333 » and ran
// into the next row.
function formatQuantity(qty, language) {
  if (typeof qty !== 'number' || !Number.isFinite(qty)) return String(qty == null ? '' : qty);
  const text = String(roundMoneyStrict(qty));
  return language === 'en' ? text : text.replace('.', ',');
}

// The largest size, from `max` down to `min` by half points, at which `text` fits `width` on one line
// in `font` (rule 30). Leaves the document set to that font and size.
function fitFontSize(doc, font, text, width, max, min) {
  doc.font(font);
  let size = max;
  while (size > min && doc.fontSize(size).widthOfString(String(text || '')) > width) size -= 0.5;
  doc.fontSize(size);
  return size;
}

// The y of the line after `text` drawn at `y` in `width` with the document's current font and size:
// `step` below for one line, plus every extra line the text wraps onto (rule 30).
function nextLineY(doc, text, y, width, step) {
  const extra = doc.heightOfString(String(text || ''), { width }) - doc.heightOfString('0', { width });
  return y + step + Math.max(0, extra);
}

// `text` cut, with an ellipsis, to the words that fit `maxLines` lines of `width` in the document's
// current font and size; unchanged when it already fits (rule 30).
function clampToLines(doc, text, width, maxLines) {
  const full = String(text || '');
  const limit = doc.heightOfString('0', { width }) * maxLines + 0.5;
  if (doc.heightOfString(full, { width }) <= limit) return full;
  let cut = full;
  while (cut.length > 1 && doc.heightOfString(`${cut}…`, { width }) > limit) cut = [...cut].slice(0, -1).join('').trimEnd();
  return `${cut}…`;
}

// Draws a serif text run by run, so one name can mix the serif and the sans bold.
function drawSerifText(doc, names, text, x, y, options = {}) {
  if (names.serif !== FACES.serif.name) {
    doc.font(names.serif).text(text, x, y, options);
    return;
  }
  const runs = serifRuns(text, names);
  runs.forEach((run, i) => {
    const last = i === runs.length - 1;
    doc.font(run.font);
    if (i === 0) doc.text(run.text, x, y, { ...options, continued: !last });
    else doc.text(run.text, { continued: !last });
  });
}

// specs/devis/devis-pdf-total-parity.md §3.2 rules 6–10 — single source of truth for the tax + grand-total
// numbers the PDF renders. Two principles, in order:
//
//   1. The document must agree with itself: the grand total is ALWAYS the stay the table actually
//      printed (`printedStayTtc`, the sum of the drawn rows) plus the tax printed above it. A total
//      that matches nothing on the page is the bug this replaces — the user got 595 € under a
//      523,92 € sub-total because the total came from a re-quote of a different pricing state.
//   2. The tax stays engine-authoritative — but only when the engine speaks for THIS document, i.e.
//      when its `finalPrice` reproduces the printed stay. Otherwise the persisted row wins: it is the
//      value the printed lines were computed with.
//
// Amends devis-pdf-and-tourist-tax-fixes.md §3.4 rule 20, which sourced both figures from the quote
// unconditionally. That rule's own bug (PDF tax 15,36 € vs. summary 16,80 €) stays fixed: a quote
// that reconciles still wins. Exported under `__test` so the invariant is provable without parsing
// the FlateDecode-compressed PDF stream.
// specs/devis/devis-pdf-total-parity.md rule 13 — the engine rounds the discounted accommodation ONCE, on
// the whole stay; rounding each season group on its own drifted by a cent (89,26 printed for 89,25).
// Every group but the last is rounded on its own; the last takes what is left of the stay's rounded
// total, so the rows add up to the engine's figure.
function discountedGroupTotals(groupTotals, factor) {
  const target = roundMoney(groupTotals.reduce((sum, total) => sum + Number(total || 0), 0) * factor);
  let drawn = 0;
  return groupTotals.map((total, index) => {
    const reduced = index === groupTotals.length - 1
      ? roundMoney(target - drawn)
      : roundMoney(Number(total || 0) * factor);
    drawn = roundMoney(drawn + reduced);
    return reduced;
  });
}

function resolveLiveTaxTotals(full, quote, printedStayTtc) {
  // Legacy callers render no table and pass nothing — the persisted stay price is their "printed" one.
  const printedStay = roundMoney(Number(printedStayTtc != null ? printedStayTtc : (full.finalPrice || 0)));
  const quoteFinalPrice = quote && quote.finalPrice != null ? Number(quote.finalPrice) : null;
  const quoteReconciles = quoteFinalPrice != null && Math.abs(quoteFinalPrice - printedStay) <= 0.01;
  // A zero `touristTaxTotal` in the quote means "engine didn't compute it", never "no tax" — keep the
  // known-good row rather than silently zeroing a persisted tax.
  const quoteTaxTotal = quote && Number(quote.touristTaxTotal || 0) > 0 ? Number(quote.touristTaxTotal) : null;
  const liveTaxTotal = quoteReconciles && quoteTaxTotal != null
    ? quoteTaxTotal
    : Number(full.touristTaxTotal || 0);
  return {
    liveTaxTotal,
    liveFinalPrice: printedStay,
    grandTotalTtc: roundMoney(printedStay + liveTaxTotal),
    quoteReconciles,
  };
}

// specs/devis/devis-offered-resource-parity.md §3 rules 3-4 — what a line COSTS the client (`billed`, 0 € on
// a geste commercial) vs what it is WORTH (`real`, struck through next to the « Offert » badge). A
// legacy row stored `offered = 1` WITH its phantom price is billed 0 here too, so an old devis prints
// right without waiting for a re-save — and never eats into the accommodation row, whose amount is
// `finalPrice` minus these billed extras. Exported under `__test`.
function lineAmounts(line) {
  const offered = isLineOffered(line);
  const stored = roundMoney(Number(line?.totalPrice || 0));
  const units = Number(line?.billedUnits || line?.quantity || 0);
  const real = roundMoney(Number(line?.originalTotalPrice || 0))
    || roundMoney(Number(line?.unitPrice || 0) * units)
    || stored;
  return { offered, billed: offered ? 0 : stored, real };
}

// specs/devis/devis-pdf-row-layout.md §3 — pure geometry of one pricing-table row. Fed the measured
// heights of what the row actually prints, it answers how tall the row is and where each piece goes
// (offsets from the row's top edge). Row heights used to be a fixed 20 / 28 px, so a designation that
// wrapped bled over the next row's band and the « Offert » badge landed on the label. Exported under
// `__test`: PDFKit encodes text as glyph indexes, so the geometry can only be proven here.
const ROW_PAD_TOP = 7;
const ROW_PAD_BOTTOM = 6;
const ROW_BADGE_GAP = 4;

// A « was » price is struck only above the billed one (specs/design-system/review-2026-10-18-reservations.md rule 2).
function showsStruckOriginal(originalTtc, billedTtc) {
  return Number(originalTtc || 0) > Number(billedTtc || 0) + 0.009;
}

function resolveRowGeometry({
  descHeight = 0, badgeHeight = 0, moneyLineHeight = 0, struckLineHeight = 0, showOriginal = false,
} = {}) {
  // The badge owns the line above the label, and takes the whole row down with it.
  const badgeBlock = badgeHeight > 0 ? badgeHeight + ROW_BADGE_GAP : 0;
  // The money column prints two lines when it strikes an original: the "was" price, then the billed one.
  const moneyHeight = showOriginal ? struckLineHeight + moneyLineHeight : moneyLineHeight;
  const lineY = ROW_PAD_TOP + badgeBlock;
  return {
    rowH: Math.ceil(ROW_PAD_TOP + badgeBlock + Math.max(descHeight, moneyHeight) + ROW_PAD_BOTTOM),
    badgeY: ROW_PAD_TOP,
    lineY,
    amountY: showOriginal ? lineY + struckLineHeight : lineY,
  };
}

// specs/reservations/domain-privatization.md rule 21 — a stay a plugin composed over several properties prints its per-property table from
// `quote.composition` (the composer's own `lines`), under the composer's own document title and property label.
function compositionOf(quote) {
  const c = quote && quote.composition;
  return c && Array.isArray(c.lines) && c.lines.length > 0 ? c : null;
}

function compositionRows(composition, language = 'fr') {
  return composition.lines.map((line) => {
    // Composed-stay-solo-parity rule 5ter — the extra-guest surcharge of a property is its own row, named like a one-property devis's; an offered one goes to the « Offert » block.
    if (line.kind === 'extraGuests') {
      const named = `${labels(language).extraGuestSupplement(Number(line.count) || 0)} — ${line.propertyName || ''}`;
      return {
        desc: named, qty: Number(line.count || 1), amount: roundMoney(Number(line.amount || 0)), badgeText: '', offered: Boolean(line.offered), surcharge: true,
      };
    }
    const detail = line.detail || (line.kind === 'extraBed' ? '' : line.status) || '';
    const label = String((language === 'en' && line.labelEn) || line.label || '');
    const head = line.kind === 'extraBed' && line.propertyName ? `${label} (${line.propertyName})` : label;
    return {
      desc: detail ? `${head} — ${detail}` : head,
      qty: Number(line.nights || 1),
      amount: roundMoney(Number(line.amount || 0)),
      // Domain-privatization rule 21bis — « Occupé », « Choisi », « Bloqué seulement » are the fiche's words: no status above a property on the PDF.
      badgeText: line.tag && line.kind !== 'property' ? String(line.tag) : '',
      foldIntoOptionId: line.foldIntoOptionId != null ? Number(line.foldIntoOptionId) : null,
    };
  });
}

// specs/settings/settings.md rule 8 — a stored logo the PDF cannot read leaves the devis without it, never without a PDF.
async function generateDevisPdf(storedFull, storedSettings, quote) {
  return renderDevisPdf(storedFull, storedSettings, quote, await readableLogo(storedSettings));
}

// specs/devis/devis-discount-line.md rule 11 — the stay discount line the document prints. It comes from the quote the devis replays when that quote is the
// stored one; otherwise (an expired devis re-priced, a stored amount above the new base, no quote at all) from what the row stored — the document never prints
// the gross total without the line, so TOTAL TTC = the printed rows + the tax − the line always is the stored total.
function stayDiscountLineOf(full, quote) {
  // The fiche's own discount, once it is not « % on the nights » (a fixed amount, or a target on the extras / everything): the engine's amount, as one line.
  const reconcilesWithStored = quote && quote.finalPrice != null && Math.abs(Number(quote.finalPrice) - Number(full.finalPrice || 0)) <= 0.01;
  if (!(quote && quote.stayDiscount) && reconcilesWithStored && Number(quote.discountAmount) > 0
    && (['extras', 'all'].includes(full.discountTarget) || Number(full.discountAmountCents) > 0)) {
    return { mode: 'amount', value: Number(quote.discountAmount), label: '', amount: roundMoney(Number(quote.discountAmount)), fromQuote: true, fromFiche: true };
  }
  const discount = quote && quote.stayDiscount;
  const reconciles = Boolean(discount) && Number(discount.amount) > 0 && quote.finalPrice != null && Math.abs(Number(quote.finalPrice) - Number(full.finalPrice || 0)) <= 0.01;
  if (reconciles) return { mode: discount.mode, value: discount.value, label: printableText(discount.label || ''), amount: roundMoney(Number(discount.amount)), fromQuote: true };
  const stored = roundMoney(Number(full.stayDiscountAmount || 0));
  if (!(stored > 0)) return null;
  const request = stayDiscountOf(full) || {};
  return { mode: request.mode, value: request.value, label: printableText(request.label || ''), amount: stored, fromQuote: false };
}

function renderDevisPdf(storedFull, storedSettings, storedQuote, logoBytes) {
  return new Promise((resolve, reject) => {
  const full = printable(storedFull);
  // The table prints the lines as sold, before the discount: the stored `finalPrice` is net of it, so the rows read it back gross (rule 11).
  const stayDiscountLine = stayDiscountLineOf(full, storedQuote);
  const quote = stayDiscountLine && stayDiscountLine.fromQuote ? { ...storedQuote, finalPrice: roundMoney(Number(storedQuote.finalPrice) + stayDiscountLine.amount) } : storedQuote;
  if (stayDiscountLine) full.finalPrice = roundMoney(Number(full.finalPrice || 0) + stayDiscountLine.amount);
  // The percent is already inside that line: the rows must not take it a second time.
  if (stayDiscountLine && stayDiscountLine.fromFiche) full.discountPercent = 0;
  const settings = printable(storedSettings);
  // 2026-06-06 — bilingual rendering (specs/devis/devis-english-language.md). The devis row
  // carries `pdfLanguage` ('fr' default, 'en' opt-in). Every literal goes through `L.<key>`
  // and every date through `fmtDate`. The "at" connector between date + time and the
  // option / resource label fallbacks (FR titles when the EN translation is empty) all
  // live in this same scope so the rest of the function stays readable.
  const language = String(full.pdfLanguage || 'fr').toLowerCase();
  const L = labels(language);
  const fmtDate = (iso) => formatDateLocalised(iso, language);
  const atSeparator = language === 'en' ? 'at' : 'à';
  // Closures bound to the current language; both delegate to the module-level resolvers exposed
  // under `__test` so unit tests can prove the renderer follows the same fallback rules.
  const optionTitle   = (opt) => __resolveOptionTitle(opt, language);
  const resourceName  = (rsc) => __resolveResourceName(rsc, language);

  const property = full.property;
  const client = full.client;
  const composition = compositionOf(quote);
  const composed = (composition && composition.display) || {};
  const display = language === 'en'
    ? { ...composed, propertyLabel: composed.propertyLabelEn || composed.propertyLabel, documentTitle: composed.documentTitleEn || composed.documentTitle }
    : composed;
  // One VAT rate per sale (specs/accounting/single-vat-rate.md §4.1), the one of the regime the devis is quoted
  // under (specs/accounting/vat-optional-mode.md rule 7). The three local bindings stay so the existing
  // `drawRow(..., rate, ...)` call sites read clearly; they all hold the same value.
  const vatRate = Number(full.vatRegime ? full.vatRegime.rate : DEFAULT_VAT_RATE);
  const vatAccommodation = vatRate;
  const vatOptions = vatRate;
  const vatResources = vatRate;
  // « Sans TVA » (specs/accounting/vat-optional-mode.md rule 12b): no VAT column, no HT, one legal mention instead.
  const notSubject = Boolean(full.vatRegime) && full.vatRegime.regime === 'not_subject';
  const legalMention = notSubject
    ? (language === 'en' ? full.vatRegime.legalMentionTextEn : full.vatRegime.legalMentionText)
    : null;

  // Client phone (single column since the Clients bloc).
  const phones = client.phone ? [String(client.phone).trim()] : [];

  // specs/design-system/ui-review-2026-10-19-operations.md rule 17 — the « Maison » identity of the app.
  const { brand: BRAND, paper: LIGHT_GRAY, rule: MID_GRAY, ink: TEXT_DARK, muted: TEXT_LIGHT, offered: OFFERED_GREEN } = PDF_PALETTE;

  // `full.__testCompress === false` keeps PDFKit's stream uncompressed so unit tests can grep
  // the raw bytes for English / French labels. Never set in production calls.
  // `full.__testFaces` swaps the font files the same way, to prove the fallback of an unreadable one.
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 34, bottom: 34, left: 45, right: 45 },
    bufferPages: true,
    compress: full.__testCompress !== false,
    info: {
      Title: `${L.documentTitle} ${full.devisNumber}`,
      Author: settings.companyName || 'GuestFlow',
    },
  });

  const F = registerFaces(doc, full.__testFaces || FACES);
  const SERIF = F.serif;

  // Collect chunks in memory (required with bufferPages:true to support switchToPage)
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  doc.on('end', () => resolve(Buffer.concat(chunks)));
  doc.on('error', reject);

  const PAGE_W = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const LEFT = doc.page.margins.left;
  const PAGE_H = doc.page.height;
  const MARGIN_TOP = doc.page.margins.top;
  const MARGIN_BOTTOM = doc.page.margins.bottom;
  const RIGHT_PAD = 6; // marge droite pour les textes alignés à droite
  // Reserve 28px at bottom for the per-page footer
  const FOOTER_H = 28;
  const CONTENT_BOTTOM = PAGE_H - MARGIN_BOTTOM - FOOTER_H;

  function checkBreak(currentY, needed = 40) {
    if (currentY + needed > CONTENT_BOTTOM) {
      doc.addPage();
      return MARGIN_TOP;
    }
    return currentY;
  }

  // ── Logo (zone blanche au-dessus de la bande) ────────────────────────────
  const LOGO_H = 60;
  const LOGO_W = 100;
  const logo = (() => {
    if (!logoBytes) return null;
    try { return doc.openImage(logoBytes); } catch (err) {
      console.error('[devisPdf] logo format not printable, PDF without it:', err && err.message);
      return null;
    }
  })();
  const HAS_LOGO = Boolean(logo);
  const BAND_TOP = 40;
  const BAND_HEIGHT = 52;

  // ── Header: serif company name and « DEVIS » on paper, a fir-green rule under them (rule 17) ──
  if (settings.companyName) {
    // Rule 30: a long name shrinks to stay on its line above the rule, down to 13 pt, then takes two
    // lines at most and ends in an ellipsis.
    doc.fontSize(fitFontSize(doc, SERIF, settings.companyName, PAGE_W * 0.55, 20, 13)).fillColor(TEXT_DARK);
    const headerName = clampToLines(doc, settings.companyName, PAGE_W * 0.55, 2);
    drawSerifText(doc, F, headerName, LEFT, BAND_TOP + 8, { width: PAGE_W * 0.55 });
  }

  doc.fontSize(22).fillColor(BRAND).font(SERIF)
    .text(L.documentTitle, LEFT + PAGE_W * 0.6, BAND_TOP + 4, { width: PAGE_W * 0.4 - RIGHT_PAD, align: 'right', characterSpacing: 1.5 });
  doc.fontSize(10).fillColor(TEXT_LIGHT).font(F.regular)
    .text(L.documentNumber(full.devisNumber), LEFT + PAGE_W * 0.6, BAND_TOP + 31, { width: PAGE_W * 0.4 - RIGHT_PAD, align: 'right' });
  doc.moveTo(LEFT, BAND_TOP + BAND_HEIGHT).lineTo(LEFT + PAGE_W, BAND_TOP + BAND_HEIGHT).strokeColor(BRAND).lineWidth(1.5).stroke();

  // ── Company & client block ───────────────────────────────────────────────
  const INFO_TOP = BAND_TOP + 74;
  // COL2 aligned with the start of the 3rd meta pill (Logement)
  const COL2 = LEFT + (PAGE_W * 2 / 3);
  const CLIENT_W = LEFT + PAGE_W - COL2;

  // Rule 30: one line of the issuer / client blocks, and the y of the next one — a name or an
  // address that wraps pushes what follows down instead of printing over it.
  function textLine(text, x, y, width, step) {
    doc.text(text, x, y, { width });
    return nextLineY(doc, text, y, width, step);
  }

  // Logo à gauche de l'émetteur (si présent)
  const EMETTEUR_LEFT = HAS_LOGO ? LEFT + LOGO_W + 12 : LEFT;
  const EMETTEUR_WIDTH = HAS_LOGO ? PAGE_W * 0.55 - LOGO_W - 12 : PAGE_W * 0.55;

  if (HAS_LOGO) {
    doc.image(logo, LEFT, INFO_TOP, { height: LOGO_H, width: LOGO_W, fit: [LOGO_W, LOGO_H], align: 'left', valign: 'center' });
  }

  // Company info (right of logo, or at LEFT if no logo)
  doc.fontSize(9).fillColor(TEXT_LIGHT).font(F.bold).text(L.issuer, EMETTEUR_LEFT, INFO_TOP);
  let cy = INFO_TOP + 14;
  doc.fontSize(10).fillColor(TEXT_DARK).font(F.bold);
  if (settings.companyName) {
    cy = textLine(settings.companyName, EMETTEUR_LEFT, cy, EMETTEUR_WIDTH, 14);
  }
  doc.font(F.regular).fontSize(9).fillColor(TEXT_LIGHT);
  if (settings.companyAddress) {
    // ui-review-2026-10-19-operations rule 49 — a blank line of the stored address (a trailing newline) prints nothing.
    const addrLines = settings.companyAddress.split('\n').filter((line) => line.trim());
    for (const line of addrLines) {
      cy = textLine(line, EMETTEUR_LEFT, cy, EMETTEUR_WIDTH, 13);
    }
  }
  if (settings.companyPhone) {
    cy = textLine(`${L.phonePrefix}${settings.companyPhone}`, EMETTEUR_LEFT, cy, EMETTEUR_WIDTH, 13);
  }
  if (settings.companyEmail) {
    cy = textLine(`${L.emailPrefix}${settings.companyEmail}`, EMETTEUR_LEFT, cy, EMETTEUR_WIDTH, 13);
  }

  // Client info (right)
  doc.fontSize(9).fillColor(TEXT_LIGHT).font(F.bold).text(L.client, COL2, INFO_TOP);
  let ccy = INFO_TOP + 14;
  doc.fontSize(10).fillColor(TEXT_DARK).font(F.bold);
  const clientName = `${client.firstName || ''} ${client.lastName || ''}`.trim();
  ccy = textLine(clientName, COL2, ccy, CLIENT_W, 14);
  doc.font(F.regular).fontSize(9).fillColor(TEXT_LIGHT);
  const clientAddrParts = [
    [client.streetNumber, client.street].filter(Boolean).join(' '),
    [client.postalCode, client.city].filter(Boolean).join(' '),
  ].filter(Boolean);
  for (const part of clientAddrParts) {
    ccy = textLine(part, COL2, ccy, CLIENT_W, 13);
  }
  for (const phone of phones) {
    if (phone) ccy = textLine(`${L.phonePrefix}${phone}`, COL2, ccy, CLIENT_W, 13);
  }
  if (client.email) {
    ccy = textLine(`${L.emailPrefix}${client.email}`, COL2, ccy, CLIENT_W, 13);
  }

  // ── Devis meta ────────────────────────────────────────────────────────────
  const META_TOP = Math.max(cy, ccy) + 18;

  const { createdAtIsoDate, validUntilIso } = resolveDevisDates(full, settings);

  // Meta pills
  const metaItems = [
    { label: L.date,       value: fmtDate(createdAtIsoDate) },
    // specs/design-system/ui-review-2026-10-19-operations.md rule 20 — the date alone: « (expiré) » is for the operator,
    // who is warned on the fiche, never for the guest.
    { label: L.validUntil, value: fmtDate(validUntilIso) },
    { label: L.property,   value: display.propertyLabel || (property ? property.name : `#${full.propertyId}`) },
  ];

  const pillW = PAGE_W / metaItems.length - 6;
  metaItems.forEach((item, i) => {
    const px = LEFT + i * (pillW + 6);
    doc.rect(px, META_TOP, pillW, 40).fill(LIGHT_GRAY);
    doc.fontSize(8).fillColor(TEXT_LIGHT).font(F.regular).text(item.label, px + 8, META_TOP + 6);
    // Rule 30: the value stays inside its pill — down to 8 pt on one line, then two lines at most.
    const valueSize = fitFontSize(doc, F.bold, item.value, pillW - 16, 10, 8);
    doc.fontSize(valueSize).fillColor(TEXT_DARK).font(F.bold)
      .text(item.value, px + 8, META_TOP + (valueSize < 10 ? 16 : 18), { width: pillW - 16, height: 22, ellipsis: true });
  });

  // ── Séjour section ────────────────────────────────────────────────────────
  const SEJ_TOP = META_TOP + 52;
  doc.fontSize(12).fillColor(BRAND).font(SERIF).text(L.stayHeading, LEFT, SEJ_TOP);
  doc.moveTo(LEFT, SEJ_TOP + 17).lineTo(LEFT + PAGE_W, SEJ_TOP + 17).strokeColor(BRAND).lineWidth(1.5).stroke();

  const nights = diffDays(full.startDate, full.endDate);

  // Ligne 1 : arrivée, départ, durée
  const row1 = [
    [L.arrival,   `${fmtDate(full.startDate)} ${atSeparator} ${full.checkInTime || '15:00'}`],
    [L.departure, `${fmtDate(full.endDate)} ${atSeparator} ${full.checkOutTime || '10:00'}`],
    [L.duration,  L.durationValue(nights)],
  ];

  // Ligne 2 : composition voyageurs
  const row2 = [[L.adults, String(full.adults || 0)]];
  if (Number(full.teens || 0) > 0) row2.push([L.teens, String(full.teens)]);
  if (Number(full.children || 0) > 0) row2.push([L.children, String(full.children)]);
  if (Number(full.babies || 0) > 0) row2.push([L.babies, String(full.babies)]);

  const ROW_H = 38;

  // Chaque ligne répartit ses items sur toute la largeur
  function drawSejRow(items, sy) {
    const gap = 8;
    const w = (PAGE_W - gap * (items.length - 1)) / items.length;
    items.forEach(([label, value], i) => {
      const sx = LEFT + i * (w + gap);
      doc.fontSize(8).fillColor(TEXT_LIGHT).font(F.regular).text(label, sx, sy);
      doc.fontSize(10).fillColor(TEXT_DARK).font(F.bold).text(value, sx, sy + 11, { width: w });
    });
  }

  const sy1 = SEJ_TOP + 22;
  drawSejRow(row1, sy1);
  const sy2 = sy1 + ROW_H;
  drawSejRow(row2, sy2);
  const sy = sy2;

  // ── Pricing table ─────────────────────────────────────────────────────────
  // The rows are collected first and drawn after the page-1 summary block, whose total is the one
  // the table adds up to (specs/design-system/ui-review-2026-10-19-operations.md rule 19).
  const COL_DESC = LEFT;
  const COL_QTY = LEFT + PAGE_W * 0.5;
  const COL_HT = LEFT + PAGE_W * 0.6;
  const COL_VAT = LEFT + PAGE_W * 0.76;
  const COL_TOTAL = LEFT + PAGE_W * 0.86;

  let rowY = 0;
  let rowIdx = 0;
  let subtotalHt = 0;
  let subtotalTtcFromRows = 0;
  const pendingRows = [];
  // Every line offered to the guest, printed once in one row (rule 18).
  const offeredLines = [];

  // A row is exactly as tall as what it prints (specs/devis/devis-pdf-row-layout.md §3): the designation is
  // measured, so a long option label simply wraps and the row grows with it.
  const DESC_W = PAGE_W * 0.48;

  // A struck-through "was" amount, right-aligned in its column, on the label's line.
  function drawStruckAmount(text, colX, colW, y) {
    doc.fontSize(7.5).fillColor(TEXT_LIGHT).font(F.regular)
      .text(text, colX, y, { width: colW, align: 'right' });
    const w = doc.widthOfString(text);
    const x = colX + colW - w;
    doc.moveTo(x, y + 4).lineTo(x + w, y + 4).strokeColor(TEXT_LIGHT).lineWidth(0.6).stroke();
  }

  function drawRow(desc, qty, totalTtc, vatRate, italic, meta = {}) {
    subtotalHt += rowHt(totalTtc, vatRate);
    subtotalTtcFromRows += Number(totalTtc || 0);
    pendingRows.push([desc, qty, totalTtc, vatRate, italic, meta]);
  }

  function paintRow(desc, qty, totalTtc, vatRate, italic, meta = {}) {
    const originalTtc = Number(meta.originalTtc || 0);
    // The original is struck only when it's higher: a strike-through reads as a reduction, so a lower
    // « was » price above a higher billed one reads as a discount that is not there
    // (specs/design-system/review-2026-10-18-reservations.md rule 2).
    const showOriginal = showsStruckOriginal(originalTtc, totalTtc);
    const hasBadge = Boolean(meta.badgeText);
    const descText = String(desc == null ? '' : desc);
    const badgeText = hasBadge ? String(meta.badgeText) : '';

    // Measure everything before drawing anything, then let the geometry resolver place it.
    doc.fontSize(9).font(italic ? F.italic : F.regular);
    const descHeight = doc.heightOfString(descText, { width: DESC_W });
    doc.font(F.regular);
    const moneyLineHeight = doc.heightOfString('0', { width: DESC_W });
    doc.fontSize(7.5).font(F.bold);
    const badgeHeight = hasBadge ? doc.heightOfString(badgeText, { width: DESC_W }) : 0;
    const struckLineHeight = doc.heightOfString('0', { width: DESC_W });
    const { rowH, badgeY, lineY: lineOffsetY, amountY: amountOffsetY } = resolveRowGeometry({
      descHeight, badgeHeight, moneyLineHeight, struckLineHeight, showOriginal,
    });

    rowY = checkBreak(rowY, rowH);
    if (rowIdx % 2 === 0) doc.rect(LEFT, rowY, PAGE_W, rowH).fill(LIGHT_GRAY);
    const rate = Number(vatRate || 0);
    const ht = rowHt(totalTtc, rate);

    // The badge owns the line above the label; every other column aligns with the label's first line.
    if (hasBadge) {
      doc.fontSize(7.5).font(F.bold).fillColor(OFFERED_GREEN)
        .text(badgeText, COL_DESC + 4, rowY + badgeY, { width: DESC_W });
    }
    const lineY = rowY + lineOffsetY;

    doc.fontSize(9).fillColor(TEXT_DARK);
    if (italic) doc.font(F.italic); else doc.font(F.regular);
    doc.text(descText, COL_DESC + 4, lineY, { width: DESC_W });
    doc.font(F.regular).text(formatQuantity(qty, language), COL_QTY, lineY, { width: PAGE_W * 0.1, align: 'center' });
    if (!notSubject) doc.text(`${rate.toFixed(2).replace('.', ',')}%`, COL_VAT, lineY, { width: PAGE_W * 0.1, align: 'center' });

    if (showOriginal) {
      const originalHt = rate > 0
        ? netFirst(originalTtc, rate).net
        : roundMoney(originalTtc);
      if (!notSubject) drawStruckAmount(formatCurrency(originalHt), COL_HT, PAGE_W * 0.16 - RIGHT_PAD, lineY);
      drawStruckAmount(formatCurrency(originalTtc), COL_TOTAL, PAGE_W * 0.14 - RIGHT_PAD, lineY);
    }
    const amountY = rowY + amountOffsetY;
    doc.fontSize(9).fillColor(TEXT_DARK);
    if (!notSubject) {
      doc.font(F.regular)
        .text(formatCurrency(ht), COL_HT, amountY, { width: PAGE_W * 0.16 - RIGHT_PAD, align: 'right' });
    }
    doc.font(F.bold)
      .text(formatCurrency(totalTtc), COL_TOTAL, amountY, { width: PAGE_W * 0.14 - RIGHT_PAD, align: 'right' });
    rowY += rowH;
    rowIdx++;
  }

  // Accommodation row(s).
  // A manual price (customPrice) overrides the engine/per-night accommodation price: render one
  // accommodation row at the manual amount (engine price struck through when it's a reduction) so the
  // HT/TTC subtotals reconcile with the grand total (finalPrice). Otherwise fall back to the per-night
  // breakdown or a flat row, applying any discount.
  const optionsTotalTtc = (full.options || []).reduce((s, o) => s + lineAmounts(o).billed, 0);
  const resourcesTotalTtc = (full.resources || []).reduce((s, r) => s + lineAmounts(r).billed, 0);
  const hasManualPrice = full.customPrice != null && full.customPrice !== '';
  // What the accommodation branches actually put on paper — the supplement fallback derives the
  // unexplained remainder from it.
  let accommodationTtcDrawn = 0;

  // Domain-privatization rule 21ter — a composed line that names a billed option of the fiche is not drawn: its amount joins that option's row.
  const billedOptionIds = new Set((full.options || []).filter((opt) => !lineAmounts(opt).offered).map((opt) => Number(opt.optionId)));
  const folds = (row) => row.foldIntoOptionId !== null && billedOptionIds.has(row.foldIntoOptionId);
  const foldedInto = new Map();

  if (composition && hasManualPrice) {
    // A negotiated price: one row at the manual amount, the engine's sum struck through, the per-property detail kept in its designation.
    const manualAccommodationTtc = roundMoney(Number(full.finalPrice || 0) - optionsTotalTtc - resourcesTotalTtc);
    const allRows = compositionRows(composition, language);
    allRows.filter((row) => row.offered).forEach((row) => offeredLines.push({ name: row.desc, real: row.amount }));
    drawRow([L.accommodation(nights), ...allRows.filter((row) => !row.offered && !folds(row)).map((r) => r.desc)].join('\n'), nights, manualAccommodationTtc, vatAccommodation, false, {
      originalTtc: roundMoney(Number(composition.subtotal || 0)),
    });
    accommodationTtcDrawn += manualAccommodationTtc;
  } else if (composition) {
    // specs/reservations/domain-privatization.md rule 16ter — the fiche's « Remise % » is taken off the composed price, so every row is drawn after it.
    const discountPercent = Number(full.discountPercent || 0);
    const allRows = compositionRows(composition, language);
    allRows.filter((row) => row.offered).forEach((row) => offeredLines.push({ name: row.desc, real: row.amount }));
    const rows = allRows.filter((row) => !row.offered);
    // Composed-stay-solo-parity rule 5ter (2026-12-09) — a property's extra-guest surcharge is drawn whole: « Remise % » takes nothing off it, like on a one-property devis.
    const discountable = rows.filter((row) => !row.surcharge);
    const discounted = discountPercent > 0
      ? discountedGroupTotals(discountable.map((row) => row.amount), Math.max(0, 1 - discountPercent / 100))
      : discountable.map((row) => row.amount);
    const drawnAmounts = rows.map((row) => (row.surcharge ? row.amount : discounted[discountable.indexOf(row)]));
    rows.forEach((row, index) => {
      const drawn = drawnAmounts[index];
      const reduced = discountPercent > 0 && !row.surcharge;
      if (folds(row)) {
        foldedInto.set(row.foldIntoOptionId, roundMoney((foldedInto.get(row.foldIntoOptionId) || 0) + drawn));
        return;
      }
      drawRow(row.desc, row.qty, drawn, vatAccommodation, false, reduced
        ? { originalTtc: row.amount, badgeText: [row.badgeText, L.accommodationDiscount(discountPercent)].filter(Boolean).join(' · ') }
        : { badgeText: row.badgeText });
      accommodationTtcDrawn += drawn;
    });
  } else if (hasManualPrice) {
    // `totalPrice` is the engine accommodation price (no extras) — the same "Prix hébergement brut"
    // shown struck in the app summary. `finalPrice` is the adjusted accommodation + options + resources,
    // so the manual accommodation amount is finalPrice minus those extras.
    const engineAccommodationTtc = roundMoney(Number(full.totalPrice || 0));
    const manualAccommodationTtc = roundMoney(Number(full.finalPrice || 0) - optionsTotalTtc - resourcesTotalTtc);
    drawRow(L.accommodation(nights), nights, manualAccommodationTtc, vatAccommodation, false, {
      originalTtc: engineAccommodationTtc,
    });
    accommodationTtcDrawn += manualAccommodationTtc;
  } else if (full.nights && full.nights.length > 0) {
    // Group consecutive nights by season
    let groups = [];
    let cur = null;
    for (const n of full.nights) {
      if (cur && cur.seasonLabel === n.seasonLabel && cur.pricingMode === n.pricingMode) {
        cur.count++;
        cur.totalPrice += n.price;
        cur.lastDate = n.date;
      } else {
        if (cur) groups.push(cur);
        cur = { seasonLabel: n.seasonLabel, pricingMode: n.pricingMode, count: 1, unitPrice: n.price, totalPrice: n.price, firstDate: n.date, lastDate: n.date };
      }
    }
    if (cur) groups.push(cur);
    const accommodationFactor = Number(full.discountPercent || 0) > 0
      ? Math.max(0, 1 - (Number(full.discountPercent || 0) / 100))
      : 1;
    const reducedTotals = discountedGroupTotals(groups.map((g) => g.totalPrice), accommodationFactor);
    groups.forEach((g, index) => {
      const label = L.accommodationWithSeason(g.count, g.seasonLabel);
      const reducedTotal = reducedTotals[index];
      drawRow(label, g.count, reducedTotal, vatAccommodation, false, {
        originalTtc: Number(g.totalPrice || 0),
        badgeText: Number(full.discountPercent || 0) > 0 ? L.accommodationDiscount(Number(full.discountPercent || 0)) : '',
      });
      accommodationTtcDrawn += reducedTotal;
    });
  } else {
    // Flat accommodation row
    const accTotal = roundMoney((full.totalPrice || 0) - optionsTotalTtc - resourcesTotalTtc);
    const accommodationFactor = Number(full.discountPercent || 0) > 0
      ? Math.max(0, 1 - (Number(full.discountPercent || 0) / 100))
      : 1;
    const reducedAccTotal = roundMoney(Number(accTotal || 0) * accommodationFactor);
    drawRow(L.accommodation(nights), nights, reducedAccTotal, vatAccommodation, false, {
      originalTtc: Number(accTotal || 0),
      badgeText: Number(full.discountPercent || 0) > 0 ? L.accommodationDiscount(Number(full.discountPercent || 0)) : '',
    });
    accommodationTtcDrawn += reducedAccTotal;
  }

  // Extra-guest supplement (specs/tariff-events-and-extra-guest-tiers §6). Until now it lived in
  // the GRAND TOTAL only, so any devis with extra guests printed a sub-total that did not match its
  // own lines. Skipped under a manual price, whose accommodation row already absorbs it.
  if (!hasManualPrice && !composition) {
    const supplementRow = resolveExtraGuestPdfRow({
      quote,
      finalPriceTtc: Number(full.finalPrice || 0),
      accommodationTtc: accommodationTtcDrawn,
      optionsTtc: optionsTotalTtc,
      resourcesTtc: resourcesTotalTtc,
    });
    if (supplementRow && supplementRow.offered) {
      offeredLines.push({ name: L.extraGuestSupplement(supplementRow.count), real: supplementRow.originalTtc });
    } else if (supplementRow) {
      drawRow(
        L.extraGuestSupplement(supplementRow.count),
        supplementRow.count || 1,
        supplementRow.totalTtc,
        vatAccommodation,
        false,
        {},
      );
    }
  }

  // Options — on a composed stay (specs/reservations/multi-property-stays.md rule 15) grouped per property in the order of its property lines, each named after its
  // property, the stay-level lines (« Forfait privatisation ») last.
  const propertyRank = new Map(((composition && composition.lines) || []).filter((line) => line.kind === 'property').map((line, index) => [Number(line.propertyId), { index, name: line.label }]));
  const groupRankOf = (opt) => (opt.propertyId != null && propertyRank.has(Number(opt.propertyId)) ? propertyRank.get(Number(opt.propertyId)).index : propertyRank.size);
  const orderedOptions = composition ? [...(full.options || [])].sort((a, b) => groupRankOf(a) - groupRankOf(b)) : (full.options || []);
  for (const opt of orderedOptions) {
    let optionLabelText = optionTitle(opt);
    if (composition && opt.propertyId != null && propertyRank.has(Number(opt.propertyId))) optionLabelText = `${optionLabelText} — ${propertyRank.get(Number(opt.propertyId)).name}`;
    // Rule 10 of specs/options/option-day-evening-prices.md — units charged at different prices read « 3 × 12,00 € · 1 × 18,00 € » under the option, as the quote groups them (never recomputed here).
    const quotedLine = ((quote && quote.optionLines) || []).find((line) => Number(line.optionId) === Number(opt.optionId) && Array.isArray(line.priceDetail) && line.priceDetail.length > 0);
    const detailText = priceDetailText(quotedLine ? quotedLine.priceDetail : opt.priceDetail, formatCurrency);
    if (detailText) optionLabelText = `${optionLabelText} — ${detailText}`;
    if (opt.autoOptionType === 'early_check_in' || opt.autoOptionType === 'late_check_out') {
      const isEarly = opt.autoOptionType === 'early_check_in';
      // Composed-stay-solo-parity rule 11 — each property bills its own hours: the row names each one's amount, not hours read from the lead property's default times.
      const quoted = ((quote && quote.optionLines) || []).find((line) => Number(line.optionId) === Number(opt.optionId) && Array.isArray(line.perProperty) && line.perProperty.length > 0);
      if (quoted) {
        optionLabelText = `${optionLabelText} — ${quoted.perProperty.map((p) => `${p.propertyName} ${formatCurrency(p.amount)}`).join(' · ')}`;
      }
      const defaultHour = isEarly
        ? timeToDecimalHour(full.property?.checkInTime || '15:00', 15)
        : timeToDecimalHour(full.property?.checkOutTime || '10:00', 10);
      const requestedHour = isEarly
        ? timeToDecimalHour(full.checkInTime || full.property?.checkInTime || '15:00', defaultHour)
        : timeToDecimalHour(full.checkOutTime || full.property?.checkOutTime || '10:00', defaultHour);
      const extraHours = isEarly
        ? Math.max(0, defaultHour - requestedHour)
        : Math.max(0, requestedHour - defaultHour);
      const hoursLabel = formatHoursLabel(extraHours);
      if (hoursLabel && !quoted) {
        optionLabelText = `${optionLabelText} (${L.extraHoursSuffix(hoursLabel)})`;
      }
    }
    const { offered, billed: stored, real } = lineAmounts(opt);
    const folded = offered ? 0 : (foldedInto.get(Number(opt.optionId)) || 0);
    if (!offered) foldedInto.delete(Number(opt.optionId));
    const billed = roundMoney(stored + folded);
    if (offered) {
      offeredLines.push({ name: optionLabelText, real });
      continue;
    }
    drawRow(optionLabelText, opt.billedUnits || opt.quantity || 1, billed, vatOptions, false, {
      originalTtc: billed,
    });
  }

  // Resources
  for (const rsc of full.resources || []) {
    const { offered, billed, real } = lineAmounts(rsc);
    if (offered) {
      offeredLines.push({ name: resourceName(rsc), real });
      continue;
    }
    drawRow(resourceName(rsc), rsc.quantity || 1, billed, vatResources, false, {
      originalTtc: billed,
    });
  }

  // Rule 18 — one row « Offert avec le séjour » naming every offered line, billed 0, valued once.
  const offeredGroup = groupOffered(offeredLines);
  if (offeredGroup) {
    drawRow(offeredGroup.names, '', 0, vatOptions, false, {
      badgeText: `${L.offeredGroup} · ${L.offeredValue(formatCurrency(offeredGroup.value))}`,
    });
  }

  // specs/devis/devis-pdf-total-parity.md §3.2 — the tax and the grand total are resolved against the stay
  // the table prints, so the totals can never contradict the lines. Resolved BEFORE drawing, so the
  // page-1 summary and the totals block print the same figure.
  const subtotalTtc = roundMoney(subtotalTtcFromRows);
  const { liveTaxTotal, grandTotalTtc: grossTotalTtc, quoteReconciles } = resolveLiveTaxTotals(full, quote, subtotalTtc);
  // Rule 11 — TOTAL TTC = the printed rows + the tax − the discount line; the page-1 summary prints this same figure.
  const grandTotalTtc = stayDiscountLine ? roundMoney(grossTotalTtc - stayDiscountLine.amount) : grossTotalTtc;

  // ── Page-1 summary: the total and when it is paid (rule 19) ───────────────
  const SUMMARY_TOP = sy + ROW_H + 6;
  const schedule = summarySchedule(full, L);
  const SUMMARY_H = Math.max(56, 16 + schedule.length * 16 + 10);
  doc.roundedRect(LEFT, SUMMARY_TOP, PAGE_W, SUMMARY_H, 6).fill(LIGHT_GRAY);
  doc.fontSize(9).fillColor(TEXT_LIGHT).font(F.regular).text(notSubject ? L.summaryTotalNoVat : L.summaryTotal, LEFT + 14, SUMMARY_TOP + 10, { width: PAGE_W * 0.4 });
  doc.fontSize(18).fillColor(TEXT_DARK).font(F.bold)
    .text(formatCurrency(grandTotalTtc), LEFT + 14, SUMMARY_TOP + 24, { width: PAGE_W * 0.4, lineBreak: false });
  const SCHED_X = LEFT + PAGE_W * 0.44;
  const SCHED_W = PAGE_W * 0.56 - 14;
  schedule.forEach((line, i) => {
    const ly = SUMMARY_TOP + 12 + i * 16;
    doc.fontSize(9).fillColor(TEXT_LIGHT).font(F.regular).text(line.label, SCHED_X, ly, { width: SCHED_W * 0.34, lineBreak: false });
    doc.font(F.bold).fillColor(TEXT_DARK)
      .text(formatCurrency(line.amount), SCHED_X + SCHED_W * 0.34, ly, { width: SCHED_W * 0.26, align: 'right', lineBreak: false });
    if (line.dueDate) {
      const dueText = L.summaryBefore(fmtDate(line.dueDate));
      doc.font(F.regular).fillColor(TEXT_LIGHT);
      // « due by 25 September 2026 » is wider than its column in English: it shrinks to fit rather than run over the amount.
      if (doc.widthOfString(dueText) > SCHED_W * 0.36) fitFontSize(doc, F.regular, dueText, SCHED_W * 0.36, 9, 6.5);
      doc.text(dueText, SCHED_X + SCHED_W * 0.64, ly, { width: SCHED_W * 0.36, align: 'right', lineBreak: false });
    }
  });
  if (typeof full.__trace === 'function') {
    full.__trace({
      event: 'summary',
      page: doc.bufferedPageRange().count,
      total: grandTotalTtc,
      stayDiscount: stayDiscountLine ? stayDiscountLine.amount : 0,
      rows: pendingRows.map(([desc, qty, amount, , , meta]) => ({ desc, qty, amount, badgeText: (meta && meta.badgeText) || '' })),
      tableTitle: display.documentTitle || L.pricingHeading,
      propertyLabel: metaItems[2].value,
    });
  }

  const TABLE_TOP = SUMMARY_TOP + SUMMARY_H + 14;
  doc.fontSize(12).fillColor(BRAND).font(SERIF).text(display.documentTitle || L.pricingHeading, LEFT, TABLE_TOP);
  doc.moveTo(LEFT, TABLE_TOP + 17).lineTo(LEFT + PAGE_W, TABLE_TOP + 17).strokeColor(BRAND).lineWidth(1.5).stroke();

  // Table header — ink on paper under the fir rule.
  const TH = TABLE_TOP + 22;
  doc.rect(LEFT, TH, PAGE_W, 18).fill(LIGHT_GRAY);
  doc.moveTo(LEFT, TH + 18).lineTo(LEFT + PAGE_W, TH + 18).strokeColor(MID_GRAY).lineWidth(0.8).stroke();
  doc.fontSize(8.5).fillColor(TEXT_DARK).font(F.bold);
  doc.text(L.colDesignation, COL_DESC + 4, TH + 5, { width: PAGE_W * 0.48 });
  doc.text(L.colQuantity,    COL_QTY,      TH + 5, { width: PAGE_W * 0.1, align: 'center' });
  if (!notSubject) {
    doc.text(L.colUnitPriceHt, COL_HT,       TH + 5, { width: PAGE_W * 0.16 - RIGHT_PAD, align: 'right' });
    doc.text(L.colVatRate,     COL_VAT,      TH + 5, { width: PAGE_W * 0.1, align: 'center' });
  }
  doc.text(notSubject ? L.colTotal : L.colTotalTtc, COL_TOTAL, TH + 5, { width: PAGE_W * 0.14 - RIGHT_PAD, align: 'right' });
  rowY = TH + 18;
  for (const args of pendingRows) paintRow(...args);

  // Table bottom border
  doc.moveTo(LEFT, rowY).lineTo(LEFT + PAGE_W, rowY).strokeColor(MID_GRAY).lineWidth(0.5).stroke();

  // ── Totals ────────────────────────────────────────────────────────────────
  let totY = checkBreak(rowY + 10, 170 + (stayDiscountLine ? 16 : 0));
  const TOTAL_LW = 200;
  const TOTAL_RX = LEFT + PAGE_W - TOTAL_LW;
  const LEFT_COL_W = Math.max(220, TOTAL_RX - LEFT - 20);
  let bankBottomY = totY;
  const BANK_BLOCK_Y_OFFSET = 6;

  if (settings.companyIban || settings.companyBic || settings.companyBankName) {
    const bankTop = totY + BANK_BLOCK_Y_OFFSET;
    let bankY = bankTop;
    // Rule 48: the lines stay inside the frame, and one that wraps pushes the next one down.
    const BANK_TEXT_W = LEFT_COL_W - 22;
    doc.fontSize(10.5).fillColor(BRAND).font(SERIF).text(L.bankHeading, LEFT, bankY, { width: BANK_TEXT_W, align: 'left' });
    bankY += 17;
    doc.fontSize(9).fillColor(TEXT_DARK).font(F.regular);
    if (settings.companyBankName) bankY = textLine(`${L.bankAccount}${settings.companyBankName}`, LEFT, bankY, BANK_TEXT_W, 13);
    if (settings.companyBic) bankY = textLine(`${L.bankBic}${settings.companyBic}`, LEFT, bankY, BANK_TEXT_W, 13);
    if (settings.companyIban) bankY = textLine(`${L.bankIban}${settings.companyIban}`, LEFT, bankY, BANK_TEXT_W, 13);

    // Discreet frame around bank details block.
    doc
      .roundedRect(LEFT - 4, bankTop - 4, LEFT_COL_W - 14, (bankY - bankTop) + 8, 3)
      .lineWidth(0.6)
      .strokeColor(MID_GRAY)
      .stroke();

    bankBottomY = bankY + 2;
  }

  const totalsTrace = [];
  function drawTotalLine(label, amount, bold, { minus = false } = {}) {
    totalsTrace.push({ label, amount: minus ? -amount : amount });
    // A discount label is free text (60 characters): it ends in an ellipsis rather than running into the amount.
    doc.fontSize(9).fillColor(TEXT_LIGHT).font(F.regular).text(label, TOTAL_RX, totY, minus ? { width: 120, height: 11, ellipsis: true, lineBreak: false } : { width: 120 });
    if (bold) doc.font(F.bold).fillColor(TEXT_DARK);
    else doc.font(F.regular).fillColor(TEXT_DARK);
    doc.text(`${minus ? '−\u00a0' : ''}${formatCurrency(amount)}`, TOTAL_RX + 120, totY, { width: 80 - RIGHT_PAD, align: 'right' });
    totY += 16;
  }

  // Rule 65 — the VAT is cut once: « Sous-total HT » is the base total of the « Récapitulatif TVA » below it, never the sum of rows rounded one by one
  // (that sum can differ from the recap by a cent).
  const recapRows = notSubject ? [] : (quote && quoteReconciles
    ? vatByRateOf(quote)
    : vatByRateOfSingleRate({ regime: full.vatRegime, rate: vatRate, net: subtotalHt, vat: roundMoney(subtotalTtc - subtotalHt) }));
  const recapBaseTotal = roundMoney(recapRows.reduce((total, row) => total + row.base, 0));
  // Rule 11 — the recap is cut on the net amounts, so with a discount line « Sous-total HT » is the rows' own, before the discount.
  if (!notSubject) drawTotalLine(L.subtotalHt, recapRows.length > 0 && !stayDiscountLine ? recapBaseTotal : subtotalHt, false);
  drawTotalLine(notSubject ? L.subtotal : L.subtotalTtc, subtotalTtc, false);
  if (liveTaxTotal > 0) {
    drawTotalLine(L.touristTax, liveTaxTotal, false);
    // Rule 8 — the detail follows the amount it explains: the engine breakdown when the quote is what
    // we printed, otherwise a breakdown derived from the row so it multiplies out to that amount.
    const engineBreakdown = quoteReconciles && quote && Number(quote.touristTaxTotal || 0) > 0;
    // One unit rate means nothing across properties with their own modes: a composed stay prints its total only.
    const taxablePersons = engineBreakdown
      ? Number(quote.touristTaxAdultsCount || 0)
      : Number(full.adults || 0);
    const taxNights = engineBreakdown
      ? Number(quote.touristTaxNights || 0)
      : Math.max(0, diffDays(full.startDate, full.endDate));
    if (!composition && taxablePersons > 0 && taxNights > 0) {
      // Engine-authoritative per-person-per-night unit; the engine resolves percentage vs
      // fixed-amount + department tax + capping into a single coherent number.
      const taxUnitAmount = engineBreakdown
        ? Number(quote.touristTaxUnitAmount || 0)
        : roundMoney(unitFromTotal(liveTaxTotal, taxNights, taxablePersons));
      const taxDetail = L.touristTaxBreakdown(taxablePersons, taxNights, formatCurrency(taxUnitAmount));
      doc.fontSize(8).fillColor(TEXT_LIGHT).font(F.italic)
        .text(taxDetail, TOTAL_RX, totY - 4, { width: TOTAL_LW - RIGHT_PAD, align: 'right' });
    }
    totY += 10;
  }
  // Rule 11 — the stay discount, the last line before TOTAL TTC (after the tourist tax and its detail), TTC and prefixed « − ».
  if (stayDiscountLine) drawTotalLine(L.stayDiscount(stayDiscountLine), stayDiscountLine.amount, false, { minus: true });

  // Total line
  doc.rect(TOTAL_RX - 10, totY - 2, TOTAL_LW + 10, 24).fill(BRAND);
  doc.fontSize(11).fillColor('#ffffff').font(F.bold)
    .text(notSubject ? L.grandTotalNoVat : L.grandTotal, TOTAL_RX - 4, totY + 4, { width: 120 });
  doc.text(formatCurrency(grandTotalTtc), TOTAL_RX + 120, totY + 4, { width: 80 - RIGHT_PAD, align: 'right' });
  totalsTrace.push({ label: notSubject ? L.grandTotalNoVat : L.grandTotal, amount: grandTotalTtc });
  if (typeof full.__traceTotals === 'function') full.__traceTotals(totalsTrace);
  totY += 30;
  if (legalMention) {
    doc.fontSize(8).fillColor(TEXT_LIGHT).font(F.italic);
    const mentionWidth = TOTAL_LW + 10;
    doc.text(legalMention, TOTAL_RX - 10, totY - 2, { width: mentionWidth, align: 'right' });
    totY += doc.heightOfString(legalMention, { width: mentionWidth }) + 4;
  }
  totY = Math.max(totY, bankBottomY);

  // specs/pricing/pricing-components.md §3 rule 15 — « Récapitulatif TVA »: one row per rate, the same template for one rate or several.
  // A « Sans TVA » stay prints none: its legal mention above is the whole VAT statement.
  if (!notSubject) {
    if (recapRows.length > 0) {
      const RECAP_W = PAGE_W * 0.7;
      const cols = [0, 0.16, 0.46, 0.73].map((f) => LEFT + RECAP_W * f);
      const colW = [0.16, 0.30, 0.27, 0.27].map((f) => RECAP_W * f);
      const touristTaxNote = liveTaxTotal > 0;
      totY = checkBreak(totY + 6, 40 + recapRows.length * 14 + (touristTaxNote ? 14 : 0));
      doc.fontSize(9).fillColor(TEXT_DARK).font(F.bold).text(L.vatRecapHeading, LEFT, totY);
      totY += 14;
      const drawRecapRow = (cells, bold, border) => {
        doc.fontSize(8.5).fillColor(bold ? TEXT_DARK : TEXT_LIGHT).font(bold ? F.bold : F.regular);
        cells.forEach((cell, i) => doc.text(cell, cols[i] + 3, totY, { width: colW[i] - RIGHT_PAD, align: i === 0 ? 'left' : 'right' }));
        totY += 13;
        if (border) doc.moveTo(LEFT, totY - 2).lineTo(LEFT + RECAP_W, totY - 2).strokeColor(MID_GRAY).lineWidth(0.5).stroke();
      };
      drawRecapRow([L.vatRecapRate, L.vatRecapBase, L.vatRecapVat, L.vatRecapTtc], true, true);
      for (const row of recapRows) {
        drawRecapRow([`${String(row.rate).replace('.', ',')} %`, formatCurrency(row.base), formatCurrency(row.vat), formatCurrency(row.ttc)], false, false);
      }
      const sum = (key) => roundMoney(recapRows.reduce((total, row) => total + row[key], 0));
      drawRecapRow([L.vatRecapTotal, formatCurrency(sum('base')), formatCurrency(sum('vat')), formatCurrency(sum('ttc'))], true, false);
      if (touristTaxNote) {
        doc.fontSize(8).fillColor(TEXT_LIGHT).font(F.italic).text(L.vatRecapTouristTax, LEFT, totY, { width: RECAP_W });
        totY += 14;
      }
    }
  }

  // ── Payment schedule ──────────────────────────────────────────────────────
  totY = checkBreak(totY, 60);
  const PAY_TOP = totY + 14;
  doc.fontSize(12).fillColor(BRAND).font(SERIF).text(L.paymentHeading, LEFT, PAY_TOP);
  doc.moveTo(LEFT, PAY_TOP + 17).lineTo(LEFT + PAGE_W, PAY_TOP + 17).strokeColor(BRAND).lineWidth(1.5).stroke();

  let py = PAY_TOP + 24;
  const payTextColor = TEXT_DARK;
  const paymentBlocks = __resolvePaymentBlocks(full, L);

  // One geometry for every schedule row, plus the mention that explains it. Rules bought here:
  //   • the amount column opens after the label instead of at a fixed offset, so a long label
  //     (« Paiement intégral : », « Security deposit: ») can't run into the figure it introduces;
  //   • a row and its mention are measured and reserved TOGETHER, so a page break can never leave the
  //     sentence stranded at the top of the next page, away from the amount it qualifies;
  //   • the transfer reference (specs/payments/quote-full-or-installments.md rule 10) sits at the right end of the row when it fits after the
  //     date, on a line of its own inside the same box when it does not: the box is as tall as what it holds.
  const REFERENCE_LINE_H = 13;
  const drawScheduleRow = ({ label, amount, dueDate, fill, boxH, step, note = null, amountSuffix = '', labelColor = TEXT_LIGHT, reference = null }) => {
    let noteH = 0;
    if (note) {
      doc.fontSize(8).font(F.italic);
      noteH = doc.heightOfString(note, { width: PAGE_W - 16 }) + 6;
    }
    doc.fontSize(9).font(F.regular);
    const amountX = LEFT + 8 + Math.max(62, doc.widthOfString(label) + 8);
    const amountText = `${formatCurrency(amount)}${amountSuffix}`;
    doc.font(F.bold);
    const amountEnd = amountX + doc.widthOfString(amountText);
    const dateText = dueDate ? `${L.payBefore}${fmtDate(dueDate)}` : '';
    const dateX = Math.max(LEFT + 170, amountEnd + 12);
    doc.font(F.regular);
    const dateEnd = dueDate ? dateX + doc.widthOfString(dateText) : amountEnd;
    const referenceText = reference ? `${L.referenceLabel}${reference}` : '';
    doc.font(F.bold);
    const referenceW = referenceText ? doc.widthOfString(referenceText) : 0;
    const referenceFits = referenceText && LEFT + PAGE_W - 8 - referenceW >= dateEnd + 12;
    const extra = referenceText && !referenceFits ? REFERENCE_LINE_H : 0;
    py = checkBreak(py, step + extra + noteH);

    doc.rect(LEFT, py, PAGE_W, boxH + extra).fill(fill);
    doc.fontSize(9).font(F.regular).fillColor(labelColor).text(label, LEFT + 8, py + 7);
    doc.font(F.bold).fillColor(payTextColor).text(amountText, amountX, py + 7);
    if (dueDate) doc.font(F.regular).fillColor(TEXT_LIGHT).text(dateText, dateX, py + 7);
    if (referenceText) {
      const referenceX = referenceFits ? LEFT + PAGE_W - 8 - referenceW : LEFT + 8;
      doc.font(F.bold).fillColor(payTextColor).text(referenceText, referenceX, referenceFits ? py + 7 : py + 7 + REFERENCE_LINE_H, { lineBreak: false });
    }
    py += step + extra;

    if (note) {
      doc.fontSize(8).font(F.italic).fillColor(TEXT_LIGHT)
        .text(note, LEFT + 8, py, { width: PAGE_W - 16 });
      py += noteH;
    }
  };

  // The heading of a numbered choice (« Option 2 — En 3 fois ») travels with the whole choice: it is reserved as one piece, so a choice is
  // never cut in two by a page break.
  const drawOptionHeading = (text, blockH) => {
    py = checkBreak(py + 4, blockH);
    doc.fontSize(10).fillColor(BRAND).font(SERIF).text(text, LEFT, py);
    py += 18;
  };

  paymentBlocks.forEach((block, index) => {
    if (block.heading) drawOptionHeading(block.heading, 24 + block.rows.reduce((sum, row) => sum + row.step + (row.note ? 22 : 0) + REFERENCE_LINE_H, 0) + (block.notes || []).length * 24);
    else if (index > 0) py += 4;
    block.rows.forEach((row) => drawScheduleRow(row));
    (block.notes || []).forEach((text) => {
      doc.fontSize(8).font(F.italic);
      const h = doc.heightOfString(text, { width: PAGE_W - 16 }) + 6;
      py = checkBreak(py, h);
      doc.fillColor(TEXT_LIGHT).text(text, LEFT + 8, py, { width: PAGE_W - 16 });
      py += h;
    });
  });

  // Caution — same column rule as the rows above: « Security deposit: » is longer than « Caution : »
  // and used to be overprinted by its own amount on the English quote.
  if (Number(full.cautionAmount || 0) > 0) {
    drawScheduleRow({
      label: L.cautionLabel, amount: full.cautionAmount, dueDate: null,
      fill: PDF_PALETTE.offeredSoft, boxH: 24, step: 30,
      amountSuffix: L.cautionOnArrival, labelColor: OFFERED_GREEN,
    });
  }

  // ── Custom footer text ────────────────────────────────────────────────────
  // Per-language: each language uses its own operator-customised footer when present, else a
  // static default in the right language (no cross-fall back: a French footer inside an EN PDF
  // would read as broken). Delegates to `__resolveFooterText` so the test surface stays small.
  const footerText = __resolveFooterText(settings, language, labels('en').defaultFooter, labels('fr').defaultFooter);

  if (footerText.trim()) {
    const footerH = doc.heightOfString(footerText, { width: PAGE_W }) + 30;
    py = checkBreak(py + 14, footerH);
    doc.rect(LEFT, py, PAGE_W, 1).fill(MID_GRAY);
    py += 8;
    doc.fontSize(9).fillColor(TEXT_LIGHT).font(F.italic)
      .text(footerText, LEFT, py, { width: PAGE_W, align: 'justify' });
    py += doc.heightOfString(footerText, { width: PAGE_W }) + 6;
  }

  // ── Per-page footer (company name + SIRET/TVA + page n/N) ─────────────────
  const legalParts = [];
  if (settings.companySiret) legalParts.push(`${L.siret}${settings.companySiret}`);
  if (settings.companyTva) legalParts.push(`${L.vatNumber}${settings.companyTva}`);
  const legalCenter = legalParts.join('   •   ');

  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  for (let i = 0; i < totalPages; i++) {
    doc.switchToPage(range.start + i);
    const fY = PAGE_H - MARGIN_BOTTOM - FOOTER_H;
    doc.rect(LEFT, fY, PAGE_W, 1).fill(MID_GRAY);
    const ftY = fY + 6;
    // Left: company name
    if (settings.companyName) {
      // Rule 30: one line, cut with an ellipsis — a wrapped name would run below the page and make
      // PDFKit add pages.
      doc.fontSize(7.5).fillColor(TEXT_LIGHT).font(F.bold);
      doc.text(clampToLines(doc, settings.companyName, PAGE_W * 0.25, 1), LEFT, ftY, { width: PAGE_W * 0.25, lineBreak: false });
    }
    // Center: SIRET / TVA — wide column + no wrap so both stay on a single line.
    if (legalCenter) {
      doc.fontSize(7.5).fillColor(TEXT_LIGHT).font(F.regular)
        .text(legalCenter, LEFT + PAGE_W * 0.25, ftY, { width: PAGE_W * 0.5, align: 'center', lineBreak: false });
    }
    // Right: page X / N
    doc.fontSize(7.5).fillColor(TEXT_LIGHT).font(F.regular)
      .text(L.pageNumber(i + 1, totalPages), LEFT + PAGE_W * 0.75, ftY, { width: PAGE_W * 0.25, align: 'right' });
  }

  doc.flushPages();
  doc.end();
  });
}

// Pure resolvers exposed for unit testing the bilingual fallback logic without rendering a
// full PDF (PDFKit encodes text as glyph indexes, so the rendered bytes can't be grep'd for
// language-specific strings). The renderer above uses the same shape inline so behaviour
// stays in sync.
function __resolveOptionTitle(opt, language) {
  const lang = String(language || 'fr').toLowerCase();
  if (lang === 'en' && opt && String(opt.titleEn || '').trim()) return String(opt.titleEn).trim();
  return opt && opt.title ? opt.title : `Option #${opt?.optionId}`;
}

function __resolveResourceName(rsc, language) {
  const lang = String(language || 'fr').toLowerCase();
  if (lang === 'en' && rsc && String(rsc.nameEn || '').trim()) return String(rsc.nameEn).trim();
  return rsc && rsc.name ? rsc.name : `Resource #${rsc?.resourceId}`;
}

// specs/payments/deposit-blocks-the-dates.md rules 1, 3 and 8 — who the payment block speaks to and what it
// calls the money:
//   • `securesDates` — only a DIRECT channel promises to hold the dates against a payment we collect;
//     a platform booking is settled by the platform, so its block stays mention-free.
//   • `isFullPayment` — a direct quote with no acompte owes ONE payment; calling 100 % of a stay a
//     « solde » would name something that never existed.
function __resolvePaymentBlock({ platform, depositAmount, balanceAmount } = {}) {
  const securesDates = isDirectChannel(platform);
  return {
    securesDates,
    isFullPayment: securesDates && Number(depositAmount || 0) <= 0 && Number(balanceAmount || 0) > 0,
  };
}

// specs/payments/quote-full-or-installments.md rules 10-11 — what « MODALITÉS DE RÈGLEMENT » prints, as blocks of rows. A devis that offers
// installments shows two choices (numbered when the first one is the single payment, so « Option 1 » and « Option 2 »); one that does not shows
// the usual rows alone, with no heading. Each payment of a direct quote carries its transfer reference; a platform quote none (the platform pays).
function __resolvePaymentBlocks(full, L) {
  const deposit = Number(full?.depositAmount || 0);
  const balance = Number(full?.balanceAmount || 0);
  const { securesDates, isFullPayment } = __resolvePaymentBlock({ platform: full?.platform, depositAmount: deposit, balanceAmount: balance });
  const number = securesDates ? referenceNumberOf({ devisNumber: full?.devisNumber }) : '';
  const reference = (suffix) => (number ? buildReference(number, suffix) : null);
  const installments = securesDates && full?.paymentOffer ? full.paymentOffer.installments : null;

  const rows = [];
  if (deposit > 0) {
    rows.push({
      label: L.depositLabel, amount: deposit, dueDate: full.depositDueDate, reference: reference('ACOMPTE'),
      fill: PDF_PALETTE.honey, boxH: 28, step: 34, note: securesDates ? L.depositSecuresDates : null,
    });
  }
  if (balance > 0) {
    rows.push({
      label: isFullPayment ? L.fullPaymentLabel : L.balanceLabel,
      amount: balance,
      dueDate: full.balanceDueDate,
      reference: reference(isFullPayment ? 'INTEGRAL' : 'SOLDE'),
      fill: isFullPayment ? PDF_PALETTE.honey : PDF_PALETTE.paper,
      boxH: isFullPayment ? 28 : 24,
      step: isFullPayment ? 34 : 30,
      note: isFullPayment ? L.fullPaymentSecuresDates : null,
    });
  }
  if (!installments) return [{ heading: null, rows }];

  const choiceRows = isFullPayment ? rows.map((row) => ({ ...row, note: L.optionFullSecuresDates })) : rows;
  const installmentRows = installments.map((item, index) => ({
    label: L.installmentLabel(item.number, installments.length),
    amount: item.amount,
    dueDate: item.dueDate,
    reference: item.reference,
    fill: index === 0 ? PDF_PALETTE.honey : PDF_PALETTE.paper,
    boxH: 24,
    step: 30,
  }));
  return [
    { heading: isFullPayment ? L.optionFullHeading : null, rows: choiceRows },
    {
      heading: (isFullPayment ? L.optionInstallmentsHeading : L.optionInstallmentsPlainHeading)(installments.length),
      rows: installmentRows,
      notes: [L.installmentsSecuresDates, L.installmentsChoose],
    },
  ];
}

function __resolveFooterText(settings, language, defaultEn, defaultFr) {
  const lang = String(language || 'fr').toLowerCase();
  const custom = lang === 'en' ? settings?.quoteFooterTextEn : settings?.quoteFooterText;
  if (custom && String(custom).trim()) return String(custom);
  return lang === 'en' ? defaultEn : defaultFr;
}

// specs/design-system/ui-review-2026-10-19-operations.md rule 18 — the offered lines, as the one row that names them.
function groupOffered(lines) {
  const list = (lines || []).filter((l) => l && String(l.name || '').trim());
  if (list.length === 0) return null;
  return {
    names: list.map((l) => String(l.name).trim()).join(', '),
    count: list.length,
    value: roundMoney(list.reduce((sum, l) => sum + Number(l.real || 0), 0)),
  };
}

// specs/design-system/ui-review-2026-10-19-operations.md rule 19 — the schedule of the page-1 summary: the acompte,
// then the solde (or the single payment of a direct quote with no acompte, named as such).
function summarySchedule(full, L) {
  const deposit = Number(full?.depositAmount || 0);
  const balance = Number(full?.balanceAmount || 0);
  const { isFullPayment } = __resolvePaymentBlock({ platform: full?.platform, depositAmount: deposit, balanceAmount: balance });
  const lines = [];
  if (deposit > 0) lines.push({ label: L.summaryDeposit, amount: deposit, dueDate: full.depositDueDate || null });
  if (balance > 0) {
    lines.push({ label: isFullPayment ? L.summaryFull : L.summaryBalance, amount: balance, dueDate: full.balanceDueDate || null });
  }
  return lines;
}

// §3.1 + §3.2 — Date du devis + Valable jusqu'au.
//
// `createdAt` is normally populated by the model (§3.1 rule 1 binds it explicitly on INSERT), as a
// UTC timestamp: the date printed is the operator's day it fell on (rule 23), not its first ten
// characters. The fallback to "today" is a legacy guard for the handful of pre-fix rows persisted
// with an empty value (devis #12102, #12097 etc. in the prod-copy DB) — without it those legacy
// PDFs show an empty "Date du devis" pill.
//
// `validUntil` is normally persisted by the model (§3.2 rule 6) as
// MAX(createdAt, MIN(createdAt + quoteValidityDays, startDate - 2)). The fallback runs the model's own
// `computeValidUntil` from `createdAt` for legacy rows where `validUntil` is NULL — the rows §3.2 rule 9 calls out as the
// forward-only safety net. Exported under `__test`.
function resolveDevisDates(full, settings) {
  const createdAtIsoDate = bookingDayOf(full.createdAt) || localTodayIso();
  if (full.validUntil) return { createdAtIsoDate, validUntilIso: String(full.validUntil) };
  const validUntilIso = computeValidUntil({
    createdAtIsoDate,
    startDateIso: String(full.startDate || ''),
    quoteValidityDays: settings ? settings.quoteValidityDays : undefined,
  }) || '';
  return { createdAtIsoDate, validUntilIso };
}

// HT of one table row: its TTC net of the line's VAT, rounded like the column prints it.
function rowHt(totalTtc, vatRate) {
  const rate = Number(vatRate || 0);
  return rate > 0 ? netFirst(Number(totalTtc || 0), rate).net : roundMoney(Number(totalTtc || 0));
}

module.exports = {
  generateDevisPdf,
  __test: {
    resolveDevisDates,
    compositionRows,
    showsStruckOriginal,
    groupOffered,
    summarySchedule,
    serifRuns,
    faceHasGlyph,
    printableText,
    formatQuantity,
    FACES,
    fitFontSize,
    clampToLines,
    registerFaces,
    nextLineY,
    PDF_PALETTE,
    resolveLiveTaxTotals,
    discountedGroupTotals,
    lineAmounts,
    resolveRowGeometry,
    resolveOptionTitle: __resolveOptionTitle,
    resolveResourceName: __resolveResourceName,
    resolveFooterText: __resolveFooterText,
    resolvePaymentBlock: __resolvePaymentBlock,
    resolvePaymentBlocks: __resolvePaymentBlocks,
  },
};
