/**
 * What a bank credit says about a devis (specs/payments/quote-full-or-installments.md rules 16, 18-19): the open devis are candidates of the reconciliation, and
 * this module judges one credit against them. Core, not plugin: the rules are the devis's, the reconciliation plugin only wires them to its credits and
 * its fiche writer (SDK 2.79.0, `coreModule('quoteTransferMatching')`).
 *
 *   candidatesOf(db)                   the devis a credit may name: stored, not converted, numbered
 *   decide(db, credit, { devis? })     null | { kind: 'certain', devisId, choice } | { kind: 'proposal', proposals: [{ devisId, choice, reason, confirmable }] }
 *   reasonText(reason)                 the home row's words
 *   confirm / recordPaid / announce    the entry point of `devisPaymentConfirmation`
 *   parseReference / referenceNumberOfStay   the references of `transferReference` / `stayTransferReference`
 *
 * A credit is CERTAIN when its text carries the number of ONE devis, its amount equals to the cent what the guest was shown for a choice (the total, or the
 * Acompte), and its suffix, if any, agrees. The amount decides, the suffix only confirms (rule 18). Everything else that names a devis is a proposal.
 */

const { parseReference, devisNumbersIn, KINDS } = require('../../payments/utils/transferReference');
const { referenceNumberOfStay } = require('../../reservations/utils/stayTransferReference');
const confirmation = require('../../devis/utils/devisPaymentConfirmation');

const REASONS = Object.freeze({
  amount: 'Numéro du devis, mais un autre montant que ceux proposés',
  'name-only': 'Montant exact et nom du client, sans le numéro du devis',
  suffix: 'Le libellé ne correspond pas au montant versé',
  ambiguous: 'Plusieurs devis correspondent à ce virement',
  manual: 'Rapprochement automatique désactivé',
  'dates-taken': 'Les dates ne sont plus libres',
  refused: 'Le devis a été refusé',
  deleted: 'Le devis n’existe plus',
  repriced: 'Le devis a changé depuis son envoi',
  'no-offer': 'Le devis ne propose plus ce règlement',
  'convert-failed': 'La conversion en réservation a été refusée',
});
const reasonText = (reason) => REASONS[reason] || REASONS['convert-failed'];

const tokens = (text) => String(text == null ? '' : text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The guest's name, as the matcher reads it: every word of 3 letters or more of the last name appears in the credit's text as a whole word (« Martin » is not in « MARTINEZ »). */
function nameInTexts(lastName, texts) {
  const words = tokens(lastName).split(' ').filter((w) => w.length >= 3);
  const haystack = ` ${tokens((texts || []).join(' '))} `;
  return words.length > 0 && words.every((w) => haystack.includes(` ${w} `));
}

function candidatesOf(db) {
  return db.prepare(`
    SELECT r.id, r.devisNumber, r.devisStatus, r.startDate, c.firstName, c.lastName
      FROM reservations r LEFT JOIN clients c ON c.id = r.clientId
     WHERE r.kind = 'devis' AND r.convertedReservationId IS NULL AND COALESCE(r.devisStatus, 'draft') <> 'converted'
       AND r.devisNumber IS NOT NULL AND r.devisNumber <> ''
     ORDER BY r.id`).all();
}

/** The suffix a guest wrote, against the choice the amount makes: none agrees with anything, `INTEGRAL` with the full payment, `ACOMPTE` with the installments. */
function suffixAgrees(ref, choice) {
  if (!ref || ref.kind === null) return true;
  if (ref.kind === KINDS.INTEGRAL) return choice === 'full';
  if (ref.kind === KINDS.ACOMPTE) return choice === 'installments';
  return false;
}

/**
 * @param {object} credit `{ id, amountCents, texts: string[] }` — counterparty, label, reference and note of the bank line
 * @returns {null | { kind: 'certain', devisId, choice, devisNumber } | { kind: 'proposal', proposals: object[] }}
 */
function decide(db, credit, { devis = null } = {}) {
  const hits = [];
  (devis || candidatesOf(db)).forEach((d) => {
    const ref = parseReference(credit.texts, d.devisNumber);
    const named = nameInTexts(d.lastName, credit.texts);
    if (!ref && !named) return;
    hits.push({ d, ref, named, judged: confirmation.judge(db, d.id, { amountCents: credit.amountCents }) });
  });
  const deleted = deletedProposals(db, credit);
  if (hits.length === 0) return deleted.length ? { kind: 'proposal', proposals: deleted } : null;

  const sure = hits.filter((h) => h.ref && h.judged.ok && suffixAgrees(h.ref, h.judged.choice));
  const numbered = hits.filter((h) => h.ref);
  if (sure.length === 1 && numbered.length === 1) {
    return { kind: 'certain', devisId: sure[0].d.id, choice: sure[0].judged.choice, devisNumber: sure[0].d.devisNumber };
  }

  const proposals = [];
  hits.forEach((h) => {
    const base = { devisId: h.d.id, devisNumber: h.d.devisNumber, clientName: [h.d.firstName, h.d.lastName].filter(Boolean).join(' ') };
    if (numbered.length > 1 && h.ref && h.judged.ok) {
      proposals.push({ ...base, choice: h.judged.choice, reason: 'ambiguous', confirmable: true });
    } else if (h.ref && h.judged.ok) {
      proposals.push({ ...base, choice: h.judged.choice, reason: 'suffix', confirmable: true });
    } else if (h.ref) {
      const reason = ['refused', 'repriced', 'deleted', 'no-offer'].includes(h.judged.reason) ? h.judged.reason : 'amount';
      proposals.push({ ...base, choice: h.judged.choice || null, reason, confirmable: false });
    } else if (h.judged.ok) {
      proposals.push({ ...base, choice: h.judged.choice, reason: 'name-only', confirmable: true });
    }
  });
  proposals.push(...deleted);
  return proposals.length ? { kind: 'proposal', proposals } : null;
}

/**
 * Rule 19 — a credit that carries a devis number no row of the base holds any more (the devis was deleted) is not lost: it is a proposal of the home,
 * reason `deleted`, never confirmable. `devisId` is 0 (no row); the number is kept in the detail.
 */
function deletedProposals(db, credit) {
  return devisNumbersIn(credit.texts)
    .filter((number) => !db.prepare('SELECT 1 FROM reservations WHERE devisNumber = ? LIMIT 1').get(number))
    .map((devisNumber) => ({ devisId: 0, devisNumber, clientName: '', choice: null, reason: 'deleted', confirmable: false }));
}

module.exports = {
  candidatesOf, decide, reasonText, suffixAgrees, nameInTexts, REASONS,
  judge: confirmation.judge,
  confirm: confirmation.confirmDevisPayment,
  recordPaid: confirmation.recordPaid,
  announce: confirmation.announceConfirmation,
  defaultDeps: confirmation.defaultDeps,
  events: (db) => require('../../devis/models/devisPaymentEventsModel').buildModel(db),
  parseReference,
  referenceNumberOfStay,
};
