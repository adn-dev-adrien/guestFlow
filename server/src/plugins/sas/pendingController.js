/**
 * « En attente » on the GuestFlow home (specs/sas/arrival-sas-rework.md rule 38): every stay in progress with a pending caution or arrival complement,
 * one line each, with the actions that settle it without opening the fiche — the same server paths as the SAS and the fiche.
 *
 *   GET  /api/sas/pending                         `{ items: [{ key, reservationId, reservationNumber, client, item, text, amount, actions }] }`
 *   POST /api/reservations/:id/pending/settle     `{ item: 'caution'|'complement', mode: 'received'|'waived'|'card'|'cheque'|'cash'|'end', plannedBankDate?, chequeNumber? }` → `{ ok, items }`
 *
 * The « Accueil » role sees the caution lines only: no amount of complement reaches it (`receptionView`).
 */

const sdk = require('../sdk');
const { emit: emitPluginEvent } = require('../sdk/eventBus');

const database = sdk.coreModule('database');
const reservationsModel = sdk.coreModule('reservationsModel');
const { pendingOf } = sdk.coreModule('pendingStayItems');
const { emailAmount } = sdk.coreModule('emailMoney');
const { isReceptionOnly } = sdk.coreModule('roles');
const { chequeRefusal, recordingRefusal, recordSasCheque } = require('./chequeSettlement');
// The stays' calendar is the lodging's: today on the Paris wall clock.
const { localIsoDate: todayIso } = sdk.coreModule('localDate');

const ACTIONS = {
  caution: [{ mode: 'received', label: 'Reçue' }, { mode: 'waived', label: 'Pas de caution' }],
  complement: [{ mode: 'card', label: 'CB' }, { mode: 'cheque', label: 'Chèque' }, { mode: 'cash', label: 'Liquide' }, { mode: 'end', label: 'En fin de séjour' }],
};
const MODES = { caution: ['received', 'waived'], complement: ['card', 'cheque', 'cash', 'end'] };

/** The lines, from the stays in progress: arrival SAS done, departure SAS not, not over. */
function listPending({ receptionOnly = false } = {}) {
  const stays = database.prepare(`
    SELECT r.id, r.reservationNumber, c.lastName FROM read_reservations r LEFT JOIN read_clients c ON c.id = r.clientId
     WHERE r.kind = 'reservation' AND r.arrivalSasDoneAt IS NOT NULL AND r.departureSasDoneAt IS NULL AND r.endDate >= ?
     ORDER BY r.startDate, r.id`).all(todayIso());
  return stays.flatMap((stay) => {
    const row = reservationsModel.getByIdWithDetails(stay.id);
    const pending = row ? pendingOf(row) : { caution: null, complement: null };
    const head = {
      reservationId: stay.id, reservationNumber: stay.reservationNumber || null, client: stay.lastName || '',
    };
    const lines = [];
    if (pending.caution) lines.push({ ...head, key: `${stay.id}:caution`, item: 'caution', text: `Caution ${emailAmount(pending.caution.amount)}`, amount: pending.caution.amount, actions: ACTIONS.caution });
    if (pending.complement && !receptionOnly) {
      lines.push({ ...head, key: `${stay.id}:complement`, item: 'complement', text: `Complément ${emailAmount(pending.complement.amount)}`, amount: pending.complement.amount, actions: ACTIONS.complement });
    }
    return lines;
  });
}

function list(req, res) {
  return res.json({ items: listPending({ receptionOnly: isReceptionOnly(req.user) }) });
}

function settle(req, res) {
  const id = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : NaN;
  const { item, mode } = req.body || {};
  if (!Number.isInteger(id) || !MODES[item] || !MODES[item].includes(mode)) return res.status(400).json({ error: 'Demande invalide.', code: 'INVALID_INPUT' });
  // The reception settles a caution at the desk, never a complement amount (no door money it does not already see).
  if (isReceptionOnly(req.user) && item !== 'caution') return res.status(403).json({ error: 'Action réservée à l’administrateur.', code: 'FORBIDDEN' });
  const row = reservationsModel.getByIdWithDetails(id);
  if (!row || row.kind !== 'reservation') return res.status(404).json({ error: 'Réservation introuvable.', code: 'RESERVATION_NOT_FOUND' });
  if (!pendingOf(row)[item]) return res.status(409).json({ error: 'Rien en attente sur ce séjour.', code: 'NOTHING_PENDING' });
  // cheque-planned-bank-date §4.3 — the planned date is checked before anything is written.
  const cheque = mode === 'cheque' ? { plannedBankDate: req.body.plannedBankDate, chequeNumber: req.body.chequeNumber } : null;
  const badCheque = chequeRefusal({ arrivalPaymentCheque: cheque });
  if (badCheque) return res.status(400).json(badCheque);
  if (cheque && item === 'complement') {
    const refusal = recordingRefusal(id, ['arrivalPaymentCheque']);
    if (refusal) return res.status(refusal.status).json(refusal.body);
  }
  let warning = null;
  if (item === 'caution') reservationsModel.settleCaution(id, { received: mode === 'received', waived: mode === 'waived' });
  else if (mode === 'end') {
    // defer-arrival-complement-to-checkout rule 23 — never deferred over an end-of-stay complement already collected (same refusal as the SAS and the fiche).
    if (Number(row.endOfStayComplementPaid || 0) === 1 || Number(row.endOfStayComplementPaidCash || 0) === 1) {
      return res.status(409).json({ error: 'Complément de fin de séjour déjà encaissé.', code: 'DEFERRAL_END_OF_STAY_SETTLED' });
    }
    reservationsModel.setComplementDeferredToCheckout(id, true);
    if (Number(row.complementDeferredToCheckout || 0) !== 1) {
      reservationsModel.addHistoryEntry(id, 'update', [
        { field: 'complementDeferredToCheckout', label: 'Complément d\'arrivée', from: 'Perçu à l\'arrivée', to: 'Perçu en fin de séjour' },
      ]);
    }
  }
  else if (cheque) {
    const before = reservationsModel.getRow(id);
    reservationsModel.settleArrivalComplement(id, { mode: 'card', date: todayIso() });
    warning = recordSasCheque(id, before, cheque, ['arrivalPaymentCheque']);
  } else reservationsModel.settleArrivalComplement(id, { mode, date: todayIso() });
  // The amount due moved: an open « Régler ma note » link is withdrawn, like after a SAS commit (arrival-sas-rework rule 40).
  emitPluginEvent('reservation.updated', { reservationId: id });
  return res.json({ ok: true, items: listPending({ receptionOnly: isReceptionOnly(req.user) }), warning });
}

/** The home's summary: one count, the stays in the detail. */
function summarize(payload) {
  const items = payload && Array.isArray(payload.items) ? payload.items : [];
  if (!items.length) return null;
  const stays = new Set(items.map((i) => i.reservationId)).size;
  return {
    count: items.length, title: 'En attente', detail: `${stays} séjour${stays > 1 ? 's' : ''} à régler`, severity: 'todo',
  };
}

module.exports = {
  list, settle, summarize, listPending,
};
