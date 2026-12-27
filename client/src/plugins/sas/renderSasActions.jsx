/**
 * renderSasActions — the footer of the SAS dialog: back / next / commit buttons of the current page.
 * A plain render function of the dialog's state (see renderSasDepartureRecap).
 */

import { Button, CircularProgress } from '@mui/material';
import { SasAnswerButtons, TENDER_TEXTS, formatCurrency } from '../sdk';

// ---- footer (page-specific forward actions) ----
export default function renderSasActions({
  sasWaiting, data, sasLock, onClose, goNext, stepKey,
  setCaution, breakfastAnyMismatch, setBreakfastWarnOpen, setLinenOk, setMissingBed, setStepKey,
  mode, setCleaningOk, setCleaningAdded, setMissingAsk, setMissingDep, setKeysReceived,
  setCautionReturned, setExtinguisherOk, setExtinguisherQty, commitWarning, onDone, preview,
  departureSplitActive, departureTendersNow, arrivalSplitActive, arrivalTendersNow, recap, commit,
  committing, pluginStepFor, chequeMissing,
}) {
  if (sasWaiting || !data) return null;
  if (sasLock) return <Button variant="contained" onClick={onClose}>Fermer</Button>;
  const quit = null;
  const next = (label = 'Suivant') => <Button variant="contained" onClick={goNext}>{label}</Button>;

  switch (stepKey) {
    case 'intro': return <>{quit}{next('Commencer')}</>;
    case 'portal': return <>{quit}{next()}</>;
    case 'caution':
      return <>{quit}
        <SasAnswerButtons
          goodLabel="Caution perçue" onGood={() => { setCaution('fait'); goNext(); }}
          badLabel="En attente" onBad={() => { setCaution('reporte'); goNext(); }}
          noLabel="Non" onNo={() => { setCaution('aucune'); goNext(); }}
        />
      </>;
    case 'options': return <>{quit}{next()}</>;
    case 'breakfast':
      return <>{quit}
        <Button variant="contained" onClick={() => { if (breakfastAnyMismatch) setBreakfastWarnOpen(true); else goNext(); }}>Suivant</Button>
      </>;
    case 'linen':
      // « Pas OK » opens the conditional linen-items page — navigate to it explicitly (the activeKeys
      // goNext() reads is computed before this setState lands). « OK » = linen fine → clear any
      // (re-edit) pre-filled missing items so they aren't billed.
      return <>{quit}
        <SasAnswerButtons
          goodLabel="OK" onGood={() => { setLinenOk(true); setMissingBed({}); goNext(); }}
          badLabel="Pas OK" onBad={() => { setLinenOk(false); setStepKey('linenItems'); }}
        />
      </>;
    case 'linenItems': return <>{quit}{next()}</>;
    case 'cleaning':
      if (mode === 'departure') {
        return <>{quit}
          <SasAnswerButtons
            goodLabel="OK" onGood={() => { setCleaningOk(true); goNext(); }}
            badLabel="Pas OK" onBad={() => { setCleaningOk(false); goNext(); }}
          />
        </>;
      }
      if (data.cleaning.included) return <>{quit}{next()}</>;
      // Cleaning NOT included → « Non merci » is the default (highlighted) button; adding it is secondary.
      return <>{quit}
        <Button variant="outlined" disabled={data.cleaning.price == null} onClick={() => { setCleaningAdded(true); goNext(); }}>Ajouter le ménage</Button>
        <Button variant="contained" onClick={() => { setCleaningAdded(false); goNext(); }}>Non merci</Button>
      </>;
    case 'linenOffers': return <>{quit}{next('Continuer')}</>;
    case 'missingAsk':
      // Asked the positive way round so « Oui » sits at the same place as on every other yes/no page
      // (2026-10-27 audit: it used to jump sides, « Oui » left here and right on the keys page).
      // « Oui » = all there → clear any (re-edit) pre-filled items so they aren't billed.
      // « Non » opens the conditional missing-items page — navigate explicitly (see linen above).
      return <>{quit}
        <SasAnswerButtons
          goodLabel="Oui" onGood={() => { setMissingAsk(false); setMissingDep({}); goNext(); }}
          badLabel="Non" onBad={() => { setMissingAsk(true); setStepKey('missingItems'); }}
        />
      </>;
    case 'missingItems': return <>{quit}{next()}</>;
    case 'keys':
      return <>{quit}
        <SasAnswerButtons
          goodLabel="Oui" onGood={() => { setKeysReceived(true); goNext(); }}
          badLabel="Non" onBad={() => { setKeysReceived(false); goNext(); }}
        />
      </>;
    case 'cautionReturn':
      return <>{quit}
        <SasAnswerButtons
          goodLabel="Rendue" onGood={() => { setCautionReturned(true); goNext(); }}
          badLabel="Dégât / litige" badTone="error" onBad={() => { setCautionReturned(false); goNext(); }}
        />
      </>;
    case 'extinguisher':
      // « Oui » = bon état → clear any (re-edit) charges so nothing is billed. « Non » opens the
      // tariff-quantity page — navigate explicitly (activeKeys is recomputed after this setState).
      return <>{quit}
        <SasAnswerButtons
          goodLabel="Oui" onGood={() => { setExtinguisherOk(true); setExtinguisherQty({}); goNext(); }}
          badLabel="Non" onBad={() => { setExtinguisherOk(false); setStepKey('extinguisherItems'); }}
        />
      </>;
    case 'extinguisherItems': return <>{quit}{next()}</>;
    case 'recap': {
      // specs/sas/sas-arrival-total-server-side.md rule 22 — recorded, on another total than the one shown.
      if (commitWarning) {
        return <Button variant="contained" onClick={() => { if (onDone) onDone(); if (onClose) onClose(); }}>Fermer</Button>;
      }
      // Rule 20 / rule 19 of the departure spec — never commit against a total the operator has not seen.
      const waiting = !preview.fresh;
      // specs/payments/mixed-method-payments.md §6 — with the lines open, the button names what it collects.
      const tenders = mode === 'departure' ? (departureSplitActive ? departureTendersNow : null) : (arrivalSplitActive ? arrivalTendersNow : null);
      const splitting = mode === 'departure' ? departureSplitActive : arrivalSplitActive;
      const splitDue = recap ? Number(mode === 'departure' ? recap.grandTotal : recap.totalAtArrival) || 0 : 0;
      // Loop t24 A24-2 — after a failed recompute the amount is unknown: the button names no figure of the older answer.
      // Loop t25 — while the lines have not reported for the due on screen (`tenders` null) the label names that due, never an older
      // report's amount, and the button waits; « — » only when the due itself is unknown (a failed recompute).
      const splitLabel = TENDER_TEXTS.collect(preview.failed ? '—' : formatCurrency(tenders && tenders.gapCents > 0 ? tenders.receivedCents / 100 : splitDue));
      return <>{quit}
        <Button
          variant="contained"
          onClick={commit}
          disabled={committing || waiting || chequeMissing || (splitting && !(tenders && tenders.canSubmit))}
          startIcon={committing ? <CircularProgress size={16} color="inherit" /> : null}
        >
          {waiting && preview.pending ? 'Calcul du total…' : (splitting ? splitLabel : 'Valider et terminer')}
        </Button>
      </>;
    }
    // A plugin step may be passed over with its own wording (« Planifier plus tard »): a check-in
    // is never blocked by it.
    default: {
      const step = pluginStepFor(stepKey);
      if (!step) return quit;
      return <>{quit}
        {step.skipLabel && <Button onClick={goNext} sx={{ color: 'text.secondary' }}>{step.skipLabel}</Button>}
        {next()}
      </>;
    }
  }
}
