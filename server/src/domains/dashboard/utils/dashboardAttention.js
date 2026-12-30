/**
 * The home's attention payload — which subjects ask for the operator, in which order, with which words
 * (specs/planning/shell-and-home-day-first.md §3.B). Pure: the controller reads each source, this module turns
 * the payloads into `{ pinned, items, total, unavailable, unavailableLabel, declared }`.
 *
 * A summary is `{ count, title, detail, severity, pinned? }`; `null` (or a count under 1) means the
 * subject has nothing to say and is left out. A source that could not be read is never dropped in
 * silence (rule 20): it is named in `unavailable`, or drawn from `FAILURE_SUMMARIES` when missing it
 * would strand a guest.
 */

const { attentionSummary: vatFranchiseSummary } = require('../../settings/utils/vatFranchise');

const SEVERITIES = ['urgent', 'todo', 'info'];

// Decision 2 of the 2026-10-18 review: what can strand a guest or lose money stays unfolded. Only
// these keys may be pinned, and only while their summary does not say `pinned: false` (rule 21).
const PINNABLE_KEYS = new Set(['gate-keys', 'payment-deadlines', 'tourist-tax-declaration']);

// What a subject becomes when its source cannot be read and silence would cost a guest (rule 20).
const FAILURE_SUMMARIES = {
  'gate-keys': { count: 1, title: 'Clés portail', detail: 'Lecture des clés impossible', severity: 'urgent' },
};

// A payment line that is truly late — not a request still to send, not an amount still to type
// (rule 21).
const OVERDUE_STATES = new Set(['deposit_overdue', 'balance_overdue', 'cancel_due', 'unpaid_at_arrival', 'platform_payout_overdue']);

const EURO = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
/** « 345,60 € » — cents always shown: a declaration is typed to the cent on the commune's portal. */
const euroCents = (amount) => EURO.format(amount);

/** « 1 clé » / « 3 clés » — the noun follows the number, the number is always written. */
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

const listOf = (payload, field) => (payload && Array.isArray(payload[field]) ? payload[field] : []);

// The row severities of the payment-deadline card (error / warning / info) in the home's words.
const ROW_SEVERITY = { error: 'urgent', warning: 'todo', info: 'info' };

/** The core subjects' summaries, keyed like the client components that unfold them. */
const CORE_SUMMARIES = {
  'payment-deadlines': (payload) => {
    const rows = listOf(payload, 'rows');
    if (!rows.length) return null;
    const state = (row) => String(row.state || '');
    const late = rows.filter((row) => OVERDUE_STATES.has(state(row))).length;
    const toRequest = rows.filter((row) => state(row).endsWith('_to_request')).length;
    const missing = rows.filter((row) => state(row) === 'platform_amount_missing').length;
    const worst = ['error', 'warning', 'info'].find((level) => rows.some((row) => row.severity === level)) || 'warning';
    return {
      count: rows.length,
      title: 'Échéances de paiement',
      detail: [
        late ? `${late} en retard` : null,
        toRequest ? `${toRequest} à demander` : null,
        missing ? `${plural(missing, 'montant à saisir', 'montants à saisir')}` : null,
      ].filter(Boolean).join(' · '),
      severity: ROW_SEVERITY[worst],
      // Unfolded above the day only while something is truly late; otherwise a row of the box.
      pinned: late > 0,
    };
  },
  // specs/tourist-tax/tourist-tax-declaration-due-alert.md rules 5-6 — one line per (month, logement) still to declare.
  'tourist-tax-declaration': (payload) => {
    const lines = listOf(payload, 'lines');
    if (!lines.length) return null;
    const late = lines.filter((line) => line.late).length;
    const months = new Set(lines.map((line) => line.month)).size;
    const total = lines.reduce((sum, line) => sum + Math.round(Number(line.amount) * 100), 0) / 100;
    const head = months === 1 ? `${lines[0].monthLabel} · ${euroCents(total)}` : `${months} mois · ${euroCents(total)}`;
    // One line only: the unfolded list below already says its month and its amount — the same information never twice (rule 6).
    if (lines.length === 1) {
      return { count: 1, title: 'Taxe de séjour à déclarer', detail: '', severity: late ? 'urgent' : 'todo', pinned: late > 0 };
    }
    return {
      count: lines.length,
      title: 'Taxe de séjour à déclarer',
      detail: late && months > 1 ? `${head} · ${late} en retard` : head,
      severity: late ? 'urgent' : 'todo',
      pinned: late > 0,
    };
  },
  'vat-franchise': (payload) => vatFranchiseSummary(payload),
  // specs/payments/cheque-planned-bank-date.md rule 25 — from the planned date on, until reconciled.
  'cheques-to-deposit': (payload) => {
    const n = listOf(payload, 'items').length;
    return n ? { count: n, title: 'Chèques à déposer', detail: `${plural(n, 'chèque', 'chèques')} · ${euroCents(payload.totalCents / 100)}`, severity: 'todo' } : null;
  },
  'ical-date-drift': (payload) => {
    const n = listOf(payload, 'alerts').length;
    return n ? { count: n, title: 'Dates iCal à valider', detail: plural(n, 'changement de dates', 'changements de dates'), severity: 'todo' } : null;
  },
  // specs/platforms/ical-date-change-auto-approval.md rule 11 — the stays whose dates moved and whose platform amounts are still to update.
  'amounts-to-update': (payload) => {
    const n = listOf(payload, 'items').length;
    return n ? { count: n, title: 'Montants à mettre à jour', detail: `${plural(n, 'séjour aux dates modifiées', 'séjours aux dates modifiées')}`, severity: 'todo' } : null;
  },
  // specs/platforms/mail-intake-on-ical-arrival.md rule 7.
  'unfilled-stays': (payload) => {
    const n = listOf(payload, 'items').length;
    return n ? { count: n, title: 'Réservations à compléter', detail: plural(n, 'fiche à compléter', 'fiches à compléter'), severity: 'todo' } : null;
  },
  'ical-cancellation': (payload) => {
    const n = listOf(payload, 'alerts').length;
    return n ? {
      count: n,
      title: 'Annulations iCal à valider',
      detail: `${plural(n, 'réservation annulée', 'réservations annulées')} sur la plateforme`,
      severity: 'todo',
    } : null;
  },
  'cancellation-compensations': (payload) => {
    const n = listOf(payload, 'pending').length;
    return n ? { count: n, title: 'Indemnités d’annulation en attente', detail: plural(n, 'versement attendu', 'versements attendus'), severity: 'todo' } : null;
  },
  'repaired-reservation-numbers': (payload) => {
    const n = listOf(payload, 'alerts').length;
    return n ? {
      count: n,
      title: 'Réservations restées sans numéro',
      detail: 'Un séjour fantôme bloque ses dates : vérifier qu’il s’agit d’un vrai séjour.',
      severity: 'todo',
    } : null;
  },
  // specs/payments/payment-link-lifecycle.md rule 43 — the stays whose dates were taken, and how many guests were not told.
  'dates-taken': (payload) => {
    const rows = listOf(payload, 'alerts');
    if (!rows.length) return null;
    const notTold = rows.filter((row) => !(row.notice && row.notice.sent)).length;
    const told = notTold === 0
      ? (rows.length > 1 ? 'clients prévenus' : 'client prévenu')
      : plural(notTold, 'client non prévenu', 'clients non prévenus');
    return { count: rows.length, title: 'Dates prises', detail: `${plural(rows.length, 'séjour', 'séjours')} · ${told}`, severity: 'todo' };
  },
  // specs/payments/payment-link-lifecycle.md rule 67 — a withdrawn link the provider still lets a guest pay.
  'payment-deactivations': (payload) => {
    const links = listOf(payload, 'links');
    if (!links.length) return null;
    const labels = [...new Set(links.map((l) => l.providerLabel).filter(Boolean))].join(', ') || 'le prestataire de paiement';
    const waiting = links.filter((l) => !l.retrying).length;
    return {
      count: links.length,
      title: 'Liens de paiement encore actifs',
      detail: waiting
        ? `À désactiver depuis ${labels}, ou en rétablissant la connexion`
        : `Désactivation en cours chez ${labels}`,
      severity: waiting ? 'urgent' : 'todo',
    };
  },
  'email-readiness': (payload) => {
    const n = Number(payload && payload.soonCount) || 0;
    return n > 0 ? {
      count: n,
      title: 'E-mails incomplets',
      detail: `${plural(n, 'point', 'points')} à compléter avant les prochaines arrivées`,
      severity: 'todo',
    } : null;
  },
  'new-reservations': (payload) => {
    const n = listOf(payload, 'alerts').length;
    return n ? { count: n, title: 'Nouvelles réservations', detail: 'Sur les dernières 24 h', severity: 'info' } : null;
  },
  // specs/payments/online-payment-notices.md rule 5 — information only, never pinned.
  'payments-received': (payload) => {
    const n = listOf(payload, 'alerts').length;
    return n ? { count: n, title: 'Paiements reçus', detail: 'Sur les dernières 24 h', severity: 'info' } : null;
  },
  // specs/payments/quote-full-or-installments.md rule 20 — information only: a devis a payment turned into a reservation, the last 7 days.
  'devis-confirmed': (payload) => {
    const n = listOf(payload, 'alerts').length;
    return n ? { count: n, title: 'Devis confirmés', detail: plural(n, 'devis devenu réservation', 'devis devenus réservations'), severity: 'info' } : null;
  },
  // Rules 18-19 — a credit names a devis and nothing converted it by itself: the operator decides.
  'devis-transfer-to-link': (payload) => {
    const n = listOf(payload, 'alerts').length;
    return n ? { count: n, title: 'Virement à rattacher à un devis', detail: plural(n, 'virement à confirmer', 'virements à confirmer'), severity: 'todo' } : null;
  },
  'email-pending': (payload) => {
    const rows = Array.isArray(payload) ? payload : [];
    if (!rows.length) return null;
    const noAddress = rows.filter((row) => !row.clientEmail).length;
    return {
      count: rows.length,
      title: 'E-mails à vérifier',
      detail: [
        `${plural(rows.length, 'message', 'messages')} à envoyer`,
        noAddress ? `${plural(noAddress, 'client', 'clients')} sans adresse` : null,
      ].filter(Boolean).join(' · '),
      severity: 'info',
    };
  },
  // specs/hosting/self-update-and-releases.md rule 30c — a failed or rolled-back run stays until it is read.
  'update-failed': (info) => {
    if (!info || !info.lastFailure || info.updateInProgress) return null;
    return { count: 1, title: info.lastFailure.title, detail: info.lastFailure.detail, severity: 'urgent' };
  },
  'update-available': (info) => {
    if (!info || !info.updateAvailable || info.updateInProgress) return null;
    // The failure card already speaks of that version and offers to retry it.
    if (info.lastFailure && info.lastFailure.to === info.latest) return null;
    if (info.dismissedVersion && info.dismissedVersion === info.latest) return null;
    return { count: 1, title: `GuestFlow ${info.latest} disponible`, detail: `Version installée : ${info.current}`, severity: 'info' };
  },
  // specs/plugins/plugin-updates-signalled.md rules 4-5 — back as soon as one plugin offers a version not put off.
  'plugin-updates': (payload) => {
    const items = listOf(payload, 'items');
    const postponed = (payload && payload.postponed) || {};
    if (items.every((i) => postponed[i.id] === i.to)) return null;
    return {
      count: items.length,
      title: plural(items.length, 'mise à jour de plugin', 'mises à jour de plugins'),
      detail: items.map((i) => `${i.name} ${i.to}`).join(' · '),
      severity: 'info',
      versions: Object.fromEntries(items.map((i) => [i.id, i.to])),
    };
  },
  'plugins-switched-off': (payload) => {
    const items = listOf(payload, 'items');
    if (!items.length) return null;
    return {
      count: items.length,
      title: items.length === 1
        ? `${items[0].name} éteint : nécessite ${items[0].requires}${items[0].need ? ` ${items[0].need}` : ''}.`
        : `Plugins éteints : ${items.length}`,
      detail: items.every((i) => i.need)
        ? `À mettre à jour puis réactiver ${payload.managed ? 'par l’exploitant' : 'depuis la page Plugins'}`
        : `À réactiver ${payload.managed ? 'par l’exploitant' : 'depuis la page Plugins'}`,
      severity: 'todo',
    };
  },
  'two-factor': (status) => (status && status.nudge
    ? { count: 1, title: 'Validation en deux étapes', detail: 'Compte protégé par le seul mot de passe.', severity: 'info' }
    : null),
};

/** A summary is usable when it has a positive whole count, words and a known severity. */
function isUsable(summary) {
  return Boolean(summary)
    && Number.isInteger(summary.count) && summary.count > 0
    && typeof summary.title === 'string' && summary.title.length > 0
    && SEVERITIES.includes(summary.severity);
}

/**
 * entries: [{ key, rank, summary, failed? }] → { pinned, items, total, unavailable, unavailableLabel,
 * declared }. Ordered by severity, then rank, then key (a stable tie-break); `total` counts the box
 * only (rule 5); `declared` lists every key that was asked, so the client can tell a subject with
 * nothing to say from a plugin that declares none (rule 22).
 */
function buildAttention(entries) {
  const list = (entries || []).filter((entry) => entry && entry.key);
  const unavailable = [];
  const resolved = list.map((entry) => {
    if (!entry.failed) return entry;
    if (FAILURE_SUMMARIES[entry.key]) return { ...entry, summary: FAILURE_SUMMARIES[entry.key] };
    unavailable.push(entry.key);
    return { ...entry, summary: null };
  });
  const subjects = resolved
    .filter((entry) => isUsable(entry.summary))
    .map((entry) => ({
      key: entry.key,
      rank: Number.isFinite(entry.rank) ? entry.rank : 1000,
      severity: entry.summary.severity,
      count: entry.summary.count,
      title: entry.summary.title,
      detail: entry.summary.detail || '',
      // The body of the card's « Plus tard » (subject `plugin-updates`).
      ...(entry.summary.versions ? { versions: entry.summary.versions } : {}),
      pin: PINNABLE_KEYS.has(entry.key) && entry.summary.pinned !== false,
    }))
    .sort((a, b) => (SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity))
      || (a.rank - b.rank)
      || a.key.localeCompare(b.key));
  const strip = ({ rank, pin, ...subject }) => subject; // eslint-disable-line no-unused-vars
  const pinned = subjects.filter((s) => s.pin).map(strip);
  const items = subjects.filter((s) => !s.pin).map(strip);
  return {
    pinned,
    items,
    total: items.reduce((sum, s) => sum + s.count, 0),
    unavailable,
    unavailableLabel: unavailable.length ? plural(unavailable.length, 'sujet indisponible', 'sujets indisponibles') : '',
    declared: [...new Set(list.map((entry) => entry.key))],
  };
}

module.exports = {
  SEVERITIES, PINNABLE_KEYS, FAILURE_SUMMARIES, OVERDUE_STATES, CORE_SUMMARIES, plural, buildAttention, isUsable,
};
