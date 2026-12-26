/**
 * renderSasDepartureRecap — the departure recap page of the SAS dialog (what is owed, the settlement and its tenders).
 * A plain render function of the dialog's state, not a component: the dialog calls it through a thin wrapper so
 * nothing about hooks, identity or output changes. The names it destructures are the dialog's state and handlers.
 */

import {
  LoadingState, formatCurrency, StaySalesSection, StatusBadge, displayDate, SasSettlementButtons, TenderLines, TENDER_TEXTS,
} from '../sdk';
import OfferableLine, { OfferAllButton } from './OfferableLine';
import { GUESTS_KEY, allOfferKeys, allOffered, canOffer, offerKeyOf } from './offerGroup';
import ChequeKept from './ChequeKept';
import { Stack, Typography, Box, Divider, LinearProgress, Button } from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import { RecapPreviewError } from './sasDialogParts';

// ---- page renderers ----
// specs/sas/sas-departure-recap-server-side.md rules 13-15, 18-20, 24 — every amount below is a field of
// the server's latest preview. A gesture flips its toggle at once (local state); the money follows
// when the server answers, and until then the last figures stay, dimmed. No figure of ours fills the gap.
export default function renderSasDepartureRecap({
  recap, preview, backToRefusingStep, isOffered, toggleOffered, setOfferedKeys, data,
  sasLock, offerPaidSale, previewDim, departureSplitActive, departurePayMode, setDeparturePayMode,
  setDepartureTenders, departureTenders, canSplitPayment, setDepartureTenderOpen, departureTenderOpen, cautionReturned,
  keysReceived, departureCheque,
}) {
  if (!recap) {
    return preview.error
      ? <RecapPreviewError error={preview.error} onRetry={preview.retry} onBack={backToRefusingStep} />
      : <LoadingState />;
  }
  const failed = preview.failed;
  const shown = (value) => (failed ? '—' : formatCurrency(value));
  const lineText = (l) => {
    const qty = Number(l.qty || 0);
    if (l.group !== 'recalled' && qty > 1 && Number(l.unitPrice) > 0 && !failed) {
      return `${l.label} : ${qty} × ${formatCurrency(l.unitPrice)} = ${formatCurrency(l.real)}`;
    }
    return `${l.label} : ${shown(l.real)}`;
  };
  const renderLine = (l, i) => (
    <OfferableLine
      key={`${l.group}${l.key || i}`}
      text={lineText(l)}
      offered={l.offerable && l.key ? isOffered(offerKeyOf(l)) : false}
      onToggle={canOffer(l) ? () => toggleOffered(offerKeyOf(l)) : undefined}
      reason={l.reason}
    />
  );
  const ownLines = recap.lines.filter((l) => l.group !== 'recalled');
  const offerAllLines = recap.lines.filter(canOffer);
  const recalledLines = recap.lines.filter((l) => l.group === 'recalled');
  const alone = recap.recall && recap.recall.framing === 'alone';
  return (
    <Stack spacing={1}>
      <Typography variant="sectionHeader">Récapitulatif fin de séjour</Typography>
      {/* specs/sas/defer-arrival-complement-to-checkout.md §3.1 rule 2 — the ménage page is hidden
          when the cleaning is already sold; say so instead of leaving a silent gap. */}
      {data.cleaning?.included && (
        <Typography variant="body2" color="text.secondary">Ménage déjà réglé — aucune facturation de fin de séjour.</Typography>
      )}
      {/* specs/sas/mid-stay-notes.md §3.5 rule 20 — read-only reminder: these prestations were
          already collected during the stay, they are NOT part of the total to collect here. */}
      {data?.staySales && <StaySalesSection section={data.staySales} onOffer={sasLock ? null : offerPaidSale} />}
      {recap.midStaySettled > 0 && !data?.staySales?.lines?.length && (
        <Typography variant="body2" color="text.secondary" sx={{ fontStyle: 'italic', fontVariantNumeric: 'tabular-nums' }}>
          Déjà réglé en séjour : {shown(recap.midStaySettled)}
        </Typography>
      )}
      {/* specs/design-system/ui-review-2026-10-19-operations.md rule 4 — nothing to collect at the door; the server
          decides it on the planned total (rule 14). */}
      {!failed && recap.nothingToCollect && (
        <Box><StatusBadge status="success" label="Rien à percevoir" icon={<CheckIcon sx={{ fontSize: 16 }} />} /></Box>
      )}
      <Box sx={{ ...previewDim, display: 'flex', flexDirection: 'column', gap: 1 }}>
        {/* Every check-out line is offerable (specs/sas/sas-offer-complement-lines.md §3.2 rule 6). */}
        {ownLines.map(renderLine)}
        {/* specs/sas/recall-unpaid-arrival-complement-at-checkout.md — the arrival complement was never
            settled. With an end-of-stay complement the arrival lines merge plainly into the same
            « à percevoir » list; alone, it keeps the warning framing, as it then genuinely signals a
            forgotten arrival collection. The server picks (rule 14). */}
        {recap.recall && !alone && recalledLines.map(renderLine)}
        {/* specs/sas/offer-whole-complement.md rule 8.bis — a note, no dialog: the gesture stays undoable until the validation. */}
        {recap.addedGuestsRemoval && isOffered(GUESTS_KEY) && (
          <Typography variant="body2" color="text.secondary">{recap.addedGuestsRemoval.text} à la validation du SAS</Typography>
        )}
        {alone && (
          <>
            <Divider />
            <Typography variant="subsectionHeader" sx={{ color: 'warning.main' }}>Compléments d'arrivée non perçus</Typography>
            {recalledLines.map(renderLine)}
            <Typography variant="body2" sx={{ fontVariantNumeric: 'tabular-nums' }}>Sous-total arrivée : <strong>{shown(recap.recall.total)}</strong></Typography>
          </>
        )}
      </Box>
      {/* specs/sas/offer-whole-complement.md rule 3 — « Tout offrir » beside the total, which vanishes once everything is offered. */}
      {!failed && offerAllLines.length > 0 && (
        <Box>
          <OfferAllButton allOffered={allOffered(offerAllLines, isOffered)} onToggle={() => setOfferedKeys(allOfferKeys(offerAllLines), !allOffered(offerAllLines, isOffered))} />
        </Box>
      )}
      <Box sx={{ position: 'relative' }}>
        {failed ? (
          <RecapPreviewError error={preview.error} onRetry={preview.retry} onBack={backToRefusingStep} />
        ) : recap.grandTotal > 0 && (
          <>
            <Divider sx={{ mb: 1 }} />
            {/* « à percevoir » serait faux sur de l'argent déjà rentré : le total reste affiché — il
                dit de quoi on parle — mais il ne réclame plus rien (rule 9bis). */}
            <Typography variant="body1" sx={{ fontWeight: 700, fontSize: '1.15rem', fontVariantNumeric: 'tabular-nums', ...previewDim }}>
              {recap.endOfStayPaid ? 'Total fin de séjour' : 'Total à percevoir'}
              {' : '}{formatCurrency(recap.grandTotal)}
            </Typography>
          </>
        )}
        {/* Its 2 px are kept while idle: a re-price never moves what follows (loop t21 UI21-1). */}
        <Box sx={{ height: 2, mt: 0.5 }}>
          {preview.pending && <LinearProgress aria-label="Calcul du total" sx={{ height: 2, borderRadius: 1 }} color="secondary" />}
        </Box>
      </Box>
      {/* Rule 24 — the operator's adjustment on the fiche wins; the computed figure stays visible. */}
      {!failed && recap.adjusted?.endOfStay && (
        <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          Montant ajusté sur la fiche (calcul : {formatCurrency(recap.adjusted.endOfStay.engineAmount)})
        </Typography>
      )}
      {!failed && recap.adjusted?.arrival && (
        <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          Complément d'arrivée ajusté sur la fiche (calcul : {formatCurrency(recap.adjusted.arrival.engineAmount)})
        </Typography>
      )}
      {/* cheque-planned-bank-date rule 10 — what a cheque paid is read-only; only what was added since is asked. */}
      {!failed && recap.cheque && (
        <>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>Règlement</Typography>
          <ChequeKept cheque={recap.cheque} />
          {recap.cheque.remaining > 0 && (
            <>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>Reste à percevoir : {shown(recap.cheque.remaining)}</Typography>
              <SasSettlementButtons value={departurePayMode} onChange={setDeparturePayMode} cheque={departureCheque} showDefer={false} />
            </>
          )}
        </>
      )}
      {!failed && !recap.cheque && recap.settleable && (
        <>
          {/* rule 9bis — encaissé à la porte : le dire, sinon l'opérateur le réclame une seconde
              fois au client, et un clic malheureux efface le paiement qui existe déjà. */}
          {recap.endOfStayPaid && (
            <Typography variant="body2" color="success.main">
              Déjà encaissé{recap.endOfStayPaid.date ? ` le ${displayDate(recap.endOfStayPaid.date)}` : ''}
              {recap.endOfStayPaid.cash ? ' (caisse interne)' : ''} — rien à percevoir.
            </Typography>
          )}
          <Typography variant="body2" sx={{ fontWeight: 600 }}>Règlement</Typography>
          {!departureSplitActive && <SasSettlementButtons value={departurePayMode} onChange={setDeparturePayMode} cheque={departureCheque} showDefer={false} />}
          {departureSplitActive && (
            // Loop t24 — the lines the operator typed come back as typed when the block reappears (a recovery, the due back from 0).
            // Loop t25 UI25-2 — the first amount takes the focus only when the operator opens the block (the toggle empties the lines); a
            // remount with lines of their own (a recovery, the due back from 0) leaves the focus on the control they just used.
            <TenderLines dueCents={Math.round(Number(recap.grandTotal) * 100)} chequeError={departureCheque.error} onChange={setDepartureTenders} initialDraft={departureTenders ? departureTenders.draft : null} autoFocus={!departureTenders} />
          )}
          {/* specs/payments/mixed-method-payments.md rule 45 — reception records the check-out with one method. */}
          {canSplitPayment && <Button
            size="small"
            variant="text"
            data-split-toggle="departure"
            sx={{ alignSelf: 'flex-start', color: 'text.secondary', minHeight: 44 }}
            onClick={() => { setDepartureTenderOpen((v) => !v); setDepartureTenders(null); }}
          >
            {departureTenderOpen ? TENDER_TEXTS.close : TENDER_TEXTS.open}
          </Button>}
        </>
      )}
      {cautionReturned === true && <Typography variant="body2" color="success.main">Caution rendue.</Typography>}
      {keysReceived === false && <Typography variant="body2" color="warning.main">⚠ Clés non récupérées.</Typography>}
    </Stack>
  );
}
