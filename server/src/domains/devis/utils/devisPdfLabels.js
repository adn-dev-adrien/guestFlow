/**
 * Devis PDF label maps — French + English.
 *
 * Single source of truth for every literal the devis PDF renders. The renderer calls
 * `labels(language).<key>`; missing language throws (fail-loud) so a typo can't silently
 * leak French into an EN PDF.
 *
 * Some entries are functions (n => string) for pluralisation / parameterised phrases.
 * Tests assert key parity between FR and EN — keep the two maps shape-identical.
 *
 * See specs/devis/devis-english-language.md §3 rules 2, 4, 5, 8, 9, 10, 11.
 */

const { stayDiscountRateText, stayDiscountLabelOf } = require('../../pricing/utils/pricing/discounts');

const INSTALMENT_WORDS = { 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five', 6: 'Six' };

const FR = Object.freeze({
  // ── Header ────────────────────────────────────────────────────────────────
  documentTitle:   'DEVIS',
  documentNumber:  (n) => `N° ${n}`,

  // ── Issuer / client blocks ────────────────────────────────────────────────
  issuer:          'ÉMETTEUR',
  client:          'CLIENT',
  phonePrefix:     'Tél : ',
  emailPrefix:     'Email : ',

  // ── Meta pills (date / valid until / property) ────────────────────────────
  date:            'Date du devis',
  validUntil:      'Valable jusqu\'au',
  property:        'Logement',

  // ── Stay block ────────────────────────────────────────────────────────────
  stayHeading:     'DÉTAIL DU SÉJOUR',
  arrival:         'Arrivée',
  departure:       'Départ',
  duration:        'Durée',
  durationValue:   (nights) => `${nights} nuit${nights > 1 ? 's' : ''}`,
  adults:          'Adultes',
  teens:           'Adolescents',
  children:        'Enfants',
  babies:          'Bébés',

  // ── Pricing table headers ─────────────────────────────────────────────────
  pricingHeading:  'DÉTAIL TARIFAIRE',
  colDesignation:  'Désignation',
  colQuantity:     'Qté',
  colUnitPriceHt:  'Total HT',
  colVatRate:      'TVA %',
  colTotalTtc:     'Total TTC',
  // « Sans TVA » (specs/accounting/vat-optional-mode.md rule 12b): one amount column, no HT / TTC wording.
  colTotal:        'Total',

  // ── Accommodation row ─────────────────────────────────────────────────────
  accommodation:           (nights) => `Hébergement — ${nights} nuit${nights > 1 ? 's' : ''}`,
  accommodationWithSeason: (nights, season) => (
    nights === 1
      ? `Hébergement — 1 nuit (${season})`
      : `Hébergement — ${nights} nuits (${season})`
  ),
  accommodationDiscount:   (pct) => `RÉDUCTION LOGEMENT ${pct}%`,
  // specs/devis/devis-discount-line.md rules 9, 11 — the stay discount line of the totals block: the operator's label (« Réduction » when none), the rate in percent mode.
  stayDiscount: ({ mode, value, label }) => `${stayDiscountLabelOf(label) || 'Réduction'}${mode === 'percent' ? ` (${stayDiscountRateText(value)} %)` : ''}`,
  // Extra-guest supplement row (specs/tariff-events-and-extra-guest-tiers §6): the count only, no
  // tier phrase (dropped 2026-11-05).
  extraGuestSupplement: (count) => (
    count > 0 ? `Surcoût voyageurs (${count} pers. au-delà du tarif de base)` : 'Surcoût voyageurs'
  ),

  // ── Option suffixes ───────────────────────────────────────────────────────
  extraHoursSuffix: (label) => `${label} suppl.`,
  offered:          'OFFERT',
  // specs/design-system/ui-review-2026-10-19-operations.md rule 18 — every offered line in one row.
  offeredGroup:     'OFFERT AVEC LE SÉJOUR',
  offeredValue:     (amount) => `valeur ${amount}`,

  // ── Bank block ────────────────────────────────────────────────────────────
  bankHeading:     'COORDONNÉES BANCAIRES',
  bankAccount:     'Dénomination du compte : ',
  bankBic:         'BIC : ',
  bankIban:        'IBAN : ',

  // ── Totals ────────────────────────────────────────────────────────────────
  subtotalHt:      'Sous-total HT',
  subtotalTtc:     'Sous-total TTC',
  subtotal:        'Sous-total',
  touristTax:      'Taxe de séjour',
  touristTaxBreakdown: (persons, nights, rate) => (
    `${persons} pers. × ${nights} nuit${nights > 1 ? 's' : ''} × ${rate} / pers./nuit`
  ),
  grandTotal:      'TOTAL TTC',
  grandTotalNoVat: 'TOTAL',
  // specs/pricing/pricing-components.md §3 rule 15 — the VAT per rate.
  vatRecapHeading: 'Récapitulatif TVA',
  vatRecapRate:    'Taux',
  vatRecapBase:    'Base HT',
  vatRecapVat:     'TVA',
  vatRecapTtc:     'TTC',
  vatRecapTotal:   'Total',
  vatRecapTouristTax: 'La taxe de séjour n’est pas soumise à la TVA.',
  // specs/design-system/ui-review-2026-10-19-operations.md rule 19 — the page-1 summary block.
  summaryTotal:    'Total du séjour TTC',
  summaryTotalNoVat: 'Total du séjour',
  summaryDeposit:  'Acompte',
  summaryBalance:  'Solde',
  summaryFull:     'Paiement intégral',
  summaryBefore:   (date) => `avant le ${date}`,

  // ── Payment terms ─────────────────────────────────────────────────────────
  paymentHeading:  'MODALITÉS DE RÈGLEMENT',
  depositLabel:    'Acompte :',
  balanceLabel:    'Solde :',
  payBefore:       'À payer avant le ',
  // specs/payments/deposit-blocks-the-dates.md rules 1 + 8 — what the payment actually buys. Wording is the one
  // the `deposit_request` email already uses, so the guest reads the same sentence twice.
  depositSecuresDates:     'Le règlement de l\'acompte bloque vos dates : tant qu\'il n\'est pas payé, elles restent disponibles et peuvent être réservées par un autre client.',
  fullPaymentLabel:        'Paiement intégral :',
  // specs/payments/quote-full-or-installments.md rules 10-11 — the two numbered choices and the transfer reference of each payment.
  referenceLabel:          'Libellé du virement : ',
  optionFullHeading:       'Option 1 — Paiement intégral',
  optionInstallmentsHeading: (count) => `Option 2 — En ${count} fois`,
  optionInstallmentsPlainHeading: (count) => `Option — En ${count} fois`,
  optionFullSecuresDates:  'Ce règlement bloque vos dates.',
  installmentLabel:        (number, count) => (Number(number) === 1 ? 'Acompte :' : (Number(number) === Number(count) ? 'Solde :' : `${number}e échéance :`)),
  installmentsSecuresDates: 'Le règlement de l\'acompte bloque vos dates ; sans lui, elles restent ouvertes à la réservation.',
  installmentsChoose:      'Pour choisir le paiement en plusieurs fois, réglez simplement l\'acompte avec son libellé, ou dites-le-nous.',
  fullPaymentSecuresDates: 'Le règlement du séjour bloque vos dates : tant qu\'il n\'est pas payé, elles restent disponibles et peuvent être réservées par un autre client.',
  cautionLabel:    'Caution :',
  cautionOnArrival: ' — à remettre le jour de votre arrivée',

  // ── Footer / page numbers ─────────────────────────────────────────────────
  defaultFooter:   'Nous vous remercions de votre intérêt et restons à votre disposition pour tout renseignement complémentaire. Dans l\'attente de votre confirmation, nous vous souhaitons une excellente journée.',
  siret:           'SIRET : ',
  vatNumber:       'N° TVA : ',
  pageNumber:      (i, n) => `Page ${i} / ${n}`,
});

const EN = Object.freeze({
  // ── Header ────────────────────────────────────────────────────────────────
  documentTitle:   'QUOTE',
  documentNumber:  (n) => `No. ${n}`,

  // ── Issuer / client blocks ────────────────────────────────────────────────
  issuer:          'ISSUER',
  client:          'CLIENT',
  phonePrefix:     'Phone: ',
  emailPrefix:     'Email: ',

  // ── Meta pills ────────────────────────────────────────────────────────────
  date:            'Quote date',
  validUntil:      'Valid until',
  property:        'Property',

  // ── Stay block ────────────────────────────────────────────────────────────
  stayHeading:     'STAY DETAILS',
  arrival:         'Check-in',
  departure:       'Check-out',
  duration:        'Duration',
  durationValue:   (nights) => `${nights} night${nights > 1 ? 's' : ''}`,
  adults:          'Adults',
  teens:           'Teens',
  children:        'Children',
  babies:          'Babies',

  // ── Pricing table headers ─────────────────────────────────────────────────
  pricingHeading:  'PRICING DETAILS',
  colDesignation:  'Description',
  colQuantity:     'Qty',
  colUnitPriceHt:  'Total excl. VAT',
  colVatRate:      'VAT %',
  colTotalTtc:     'Total incl. VAT',
  colTotal:        'Total',

  // ── Accommodation row ─────────────────────────────────────────────────────
  accommodation:           (nights) => `Accommodation — ${nights} night${nights > 1 ? 's' : ''}`,
  accommodationWithSeason: (nights, season) => (
    nights === 1
      ? `Accommodation — 1 night (${season})`
      : `Accommodation — ${nights} nights (${season})`
  ),
  accommodationDiscount:   (pct) => `ACCOMMODATION DISCOUNT ${pct}%`,
  stayDiscount: ({ mode, value, label }) => `${stayDiscountLabelOf(label) || 'Discount'}${mode === 'percent' ? ` (${stayDiscountRateText(value).replace(',', '.')}%)` : ''}`,
  extraGuestSupplement: (count) => (
    count > 0
      ? `Extra-guest supplement (${count} ${count > 1 ? 'guests' : 'guest'} above the base rate)`
      : 'Extra-guest supplement'
  ),

  // ── Option suffixes ───────────────────────────────────────────────────────
  extraHoursSuffix: (label) => `${label} extra`,
  offered:          'INCLUDED',
  offeredGroup:     'INCLUDED WITH THE STAY',
  offeredValue:     (amount) => `worth ${amount}`,

  // ── Bank block ────────────────────────────────────────────────────────────
  bankHeading:     'BANK DETAILS',
  bankAccount:     'Account name: ',
  bankBic:         'BIC: ',
  bankIban:        'IBAN: ',

  // ── Totals ────────────────────────────────────────────────────────────────
  subtotalHt:      'Subtotal excl. VAT',
  subtotalTtc:     'Subtotal incl. VAT',
  subtotal:        'Subtotal',
  touristTax:      'Tourist tax',
  touristTaxBreakdown: (persons, nights, rate) => (
    `${persons} guest${persons > 1 ? 's' : ''} × ${nights} night${nights > 1 ? 's' : ''} × ${rate} / guest / night`
  ),
  grandTotal:      'TOTAL incl. VAT',
  grandTotalNoVat: 'TOTAL',
  vatRecapHeading: 'VAT summary',
  vatRecapRate:    'Rate',
  vatRecapBase:    'Net base',
  vatRecapVat:     'VAT',
  vatRecapTtc:     'Gross',
  vatRecapTotal:   'Total',
  vatRecapTouristTax: 'Tourist tax is not subject to VAT.',
  summaryTotal:    'Total for the stay incl. VAT',
  summaryTotalNoVat: 'Total for the stay',
  summaryDeposit:  'Deposit',
  summaryBalance:  'Balance',
  summaryFull:     'Full payment',
  summaryBefore:   (date) => `due by ${date}`,

  // ── Payment terms ─────────────────────────────────────────────────────────
  paymentHeading:  'PAYMENT TERMS',
  depositLabel:    'Deposit:',
  balanceLabel:    'Balance:',
  payBefore:       'Due before ',
  depositSecuresDates:     'Paying the deposit secures your dates: until it is paid, they remain available and may be booked by another guest.',
  fullPaymentLabel:        'Full payment:',
  referenceLabel:          'Transfer reference: ',
  optionFullHeading:       'Option 1 — Full payment',
  optionInstallmentsHeading: (count) => `Option 2 — ${INSTALMENT_WORDS[count] || count} instalments`,
  optionInstallmentsPlainHeading: (count) => `Option — ${INSTALMENT_WORDS[count] || count} instalments`,
  optionFullSecuresDates:  'This payment secures your dates.',
  installmentLabel:        (number, count) => (Number(number) === Number(count) && Number(number) > 1 ? 'Balance:' : ({ 1: 'Deposit:', 2: '2nd instalment:', 3: '3rd instalment:' }[Number(number)] || `${number}th instalment:`)),
  installmentsSecuresDates: 'Paying the deposit secures your dates; without it, they remain open to booking.',
  installmentsChoose:      'To choose the instalment plan, simply pay the deposit with its reference, or let us know.',
  fullPaymentSecuresDates: 'Paying for the stay secures your dates: until it is paid, they remain available and may be booked by another guest.',
  cautionLabel:    'Security deposit:',
  cautionOnArrival: ' — payable on arrival',

  // ── Footer / page numbers ─────────────────────────────────────────────────
  defaultFooter:   'We thank you for your interest and remain at your disposal for any further information. We look forward to your confirmation. Have a great day.',
  siret:           'SIRET: ',
  vatNumber:       'VAT No.: ',
  pageNumber:      (i, n) => `Page ${i} / ${n}`,
});

const MAPS = { fr: FR, en: EN };

function labels(language) {
  const lang = String(language || '').toLowerCase();
  const map = MAPS[lang];
  if (!map) {
    throw new Error(`devisPdfLabels: unknown language "${language}" (supported: ${Object.keys(MAPS).join(', ')})`);
  }
  return map;
}

// Exposed for tests + future "supported language list" UI.
function supportedLanguages() {
  return Object.keys(MAPS);
}

module.exports = {
  labels,
  supportedLanguages,
  FR,
  EN,
};
