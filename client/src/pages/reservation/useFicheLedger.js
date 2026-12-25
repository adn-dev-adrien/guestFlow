import { useRef, useCallback, useState } from 'react';
import { isLinkAlreadyPaid } from '../../constants/paymentLinks';
import { paymentsApi } from '../../services/paymentsApi';
import { reservationsApi } from '../../services/reservationsApi';
import { formatCurrency } from '../../utils/formatters';

// The payment ledger, payment links, refunds and the history panel.
export function useFicheLedger(ctx) {
  const {
    selectedProp, form, buildFicheQuoteBody, ledgerEditMarkerRef, setForm, editingReservationId,
    reloadReservationFinance, showWarning, isDirty, isReservationLocked, handleSaveReservation, showSuccess, showError,
    setRefundsVersion, setRefundRegister, alert, setHistoryLoading, setHistoryEntries, historyOpen, historyEntries,
    setHistoryOpen,
  } = ctx;

  // specs/reservations/reservation-fiche-declutter.md rule 12 — « Encaisser » of the summary asks « Finance » to open the form of the row to collect: `{ key, remainder, nonce }`
  // (`remainder`: the target of the reste of a row paid in part, else null), cleared once taken.
  const [collectRequest, setCollectRequest] = useState(null);
  const requestCollect = useCallback((key, remainder = null) => setCollectRequest({ key, remainder, nonce: Date.now() }), []);

  // ── specs/payments/reservation-payment-ledger.md — the ledger's round-trips ───────────────────────────────
  // Rule 21 — the amount editor asks the live quote; the server answers the refusal or the effects.
  // The body is the fiche's as it stands (rule 94 reading, loop t17 UI17-1), never the one the last live quote cached.
  const checkLedgerEdit = async (row, amount) => {
    if (!selectedProp || !form.startDate || !form.endDate) return { ok: false, reason: 'Calcul en cours : réessayer.' };
    const quote = await reservationsApi.calculatePrice(buildFicheQuoteBody({ ledgerEdit: { row, amount } }));
    return quote.ledgerEdit || { ok: false, reason: 'Calcul impossible.' };
  };
  // specs/platforms/platform-host-statement-and-commission-vat.md rule 10 — what the server says of a statement still in the editor: the fiche's quote with
  // the draft figures on it. The lines, warnings and refusals come back worded; the adjusted option lines of rule 2 are in them.
  // Stable across renders: the editor reads again only when its own figures change, not each time the fiche renders.
  const quoteBodyBuilderRef = useRef(null);
  quoteBodyBuilderRef.current = buildFicheQuoteBody;
  const previewStatementDraft = useCallback(async (draft) => {
    const quote = await reservationsApi.calculatePrice(quoteBodyBuilderRef.current(draft));
    return quote.platformStatement || null;
  }, []);
  // « Valider » applies the server's form fields verbatim; the save traces it (rule 23).
  const applyLedgerPatch = useCallback((patch) => {
    const { ledgerAmountEdit, ...fields } = patch || {};
    if (ledgerAmountEdit) ledgerEditMarkerRef.current = ledgerAmountEdit;
    if (Object.keys(fields).length > 0) setForm((prev) => ({ ...prev, ...fields }));
  }, []);

  // Rule 10 — a mark saves the fiche first only when the operator changed something, so it is never
  // recorded against an amount the server has not stored, and never forces a re-pricing on its own.
  const markFromLedger = (body) => new Promise((resolve) => {
    const action = async () => {
      try {
        const answer = await reservationsApi.markPayment(editingReservationId, body);
        await reloadReservationFinance();
        // Rule 37 — recorded, but its accounting split falls back to the stored amounts.
        if (answer && answer.warning) showWarning(answer.warning);
        resolve({ ok: true });
      } catch (err) {
        if (err && err.code === 'AMOUNT_CHANGED') await reloadReservationFinance();
        resolve({ ok: false, error: err?.message || 'Enregistrement impossible.', field: err?.field || null });
      }
    };
    if (!isDirty) { action(); return; }
    // A locked fiche is never saved whole to record a payment (review of #727, B1): the operator
    // saves or cancels his edits first.
    if (isReservationLocked) {
      resolve({ ok: false, error: 'Fiche modifiée : enregistrer ou annuler les modifications avant de marquer un paiement.' });
      return;
    }
    Promise.resolve(handleSaveReservation(action)).then((saved) => { if (saved === false) resolve({ ok: false }); });
  });

  // Rule 28 — « Renvoyer la demande » on a still-due row whose link was retired. On LINK_ALREADY_PAID the
  // server booked the payment (specs/payments/payment-link-lifecycle.md rule 50): the fiche re-reads its money, like the
  // solde and devis senders below.
  const resendPaymentRequest = async (type) => {
    try {
      const r = await paymentsApi.sendPaymentRequestOfType(editingReservationId, type);
      showSuccess(`Demande envoyée — lien de paiement de ${formatCurrency(Number(r.amountCents || 0) / 100)} envoyé à ${r.recipientEmail || 'le client'}.`);
      await reloadReservationFinance();
    } catch (e) {
      showError(e.message || 'Envoi impossible.');
      if (isLinkAlreadyPaid(e)) await reloadReservationFinance();
    }
  };

  // specs/payments/payment-link-lifecycle.md rule 42 — « Retirer le lien ». The fiche re-reads its finance; a devis
  // re-runs its quote, whose ledger carries the links. A link just paid was booked by the server: re-read too.
  const withdrawPaymentLink = async (linkId) => {
    const reread = () => (editingReservationId ? reloadReservationFinance() : setRefundsVersion((v) => v + 1));
    try {
      await paymentsApi.withdrawPaymentLink(linkId);
      showSuccess('Lien retiré.');
      await reread();
    } catch (e) {
      showError(e.message || 'Retrait impossible.');
      if (isLinkAlreadyPaid(e)) await reread();
    }
  };

  // specs/payments/payment-link-lifecycle.md rule 56 — a payment received after a withdrawal by hand, settled by the operator.
  const settlePaymentLink = async (linkId, outcome) => {
    const reread = () => (editingReservationId ? reloadReservationFinance() : setRefundsVersion((v) => v + 1));
    try {
      await paymentsApi.settlePaymentLink(linkId, outcome);
      showSuccess(outcome === 'refunded' ? 'Paiement marqué remboursé.' : 'Paiement enregistré sur le séjour.');
      await reread();
    } catch (e) {
      showError(e.message || 'Enregistrement impossible.');
    }
  };

  // specs/payments/reservation-refunds.md §4.3 — the two mutations. Both replace the whole register with the
  // server's answer and bump `refundsVersion` so the quote (and thus the fiche's « total de séjour »)
  // is recomputed. `createRefund` lets the API error bubble up: the dialog renders it inline.
  const applyRefundPayload = useCallback((payload) => {
    if (!payload) return;
    setRefundRegister({
      refunds: payload.refunds || [],
      refundableLines: payload.refundableLines || [],
      refundTotals: payload.refundTotals || { book: 0, withCash: 0 },
      collectedTtc: Number(payload.collectedTtc || 0),
    });
    setRefundsVersion((v) => v + 1);
  }, []);

  const createRefund = useCallback(async (payload) => {
    const res = await reservationsApi.createReservationRefund(editingReservationId, payload);
    applyRefundPayload(res);
    // The stored ledger moved with the refund (the trop-perçu row, the « Remboursement » row): re-read it, or a
    // second click refunds the same money again.
    await reloadReservationFinance();
  }, [editingReservationId, applyRefundPayload, reloadReservationFinance]);

  const deleteRefund = useCallback(async (refundId) => {
    try {
      applyRefundPayload(await reservationsApi.deleteReservationRefund(editingReservationId, refundId));
      await reloadReservationFinance();
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message || 'Impossible de supprimer ce remboursement.' });
    }
  }, [editingReservationId, applyRefundPayload, reloadReservationFinance, alert]);

  const loadHistory = useCallback(async () => {
    if (!editingReservationId) return;
    try {
      setHistoryLoading(true);
      const rows = await reservationsApi.getReservationHistory(editingReservationId);
      setHistoryEntries(Array.isArray(rows) ? rows : []);
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message || 'Impossible de charger l\'historique.' });
    } finally {
      setHistoryLoading(false);
    }
  }, [editingReservationId, alert]);

  const toggleHistory = async () => {
    if (!historyOpen && historyEntries.length === 0) {
      await loadHistory();
    }
    setHistoryOpen((prev) => !prev);
  };

  return {
    createRefund, deleteRefund, checkLedgerEdit, applyLedgerPatch, markFromLedger, resendPaymentRequest,
    withdrawPaymentLink, settlePaymentLink, previewStatementDraft, toggleHistory, collectRequest, setCollectRequest, requestCollect,
  };
}
