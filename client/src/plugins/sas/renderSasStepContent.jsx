/**
 * renderSasStepContent — the body of the current step of the SAS dialog (linen, breakfast, caution, keys, payment…).
 * A plain render function of the dialog's state (see renderSasDepartureRecap).
 */

import {
  LoadingState, ErrorAlert, getPlatformColor, formatPlatformLabel, SasIntroDateRow, Contribution, SasKeypadCode, formatCurrency, TimeField, WheatIcon, BaguetteIcon, PRICE_TYPE_LABELS, SasRecapFrame, StaySalesSection, SasSettlementButtons, StatusBadge, TenderLines, TENDER_TEXTS,
} from '../sdk';
import { Stack, Box, Typography, Chip, Divider, TextField, Alert, LinearProgress, Button } from '@mui/material';
import PeopleIcon from '@mui/icons-material/People';
import { alpha } from '@mui/material/styles';
import LocalCafeIcon from '@mui/icons-material/LocalCafe';
import EmojiFoodBeverageIcon from '@mui/icons-material/EmojiFoodBeverage';
import FreeBreakfastIcon from '@mui/icons-material/FreeBreakfast';
import LocalDrinkIcon from '@mui/icons-material/LocalDrink';
import BakeryDiningIcon from '@mui/icons-material/BakeryDining';
import SasOfferRow from './SasOfferRow';
import OfferableLine, { OfferAllButton } from './OfferableLine';
import { GUESTS_KEY, allOfferKeys, allOffered, canOffer, offerKeyOf } from './offerGroup';
import ChequeKept from './ChequeKept';
import CheckIcon from '@mui/icons-material/Check';
import { CountStepper, RecapPreviewError } from './sasDialogParts';

export default function renderSasStepContent({
  sasWaiting, error, data, stepKey, r, mode,
  portalContributions, portalLead, caution, breakfastTime, setBreakfastTime, breakfast,
  setBreakfast, breakfastMismatch, breakfastTotal, breakfastPersons, breakfastFood, setBreakfastFood,
  breakfastFoodMismatch, breakfastFoodTotal, breakfastNote, setBreakfastNote, bedItems, QtyRow,
  missingBed, setMissingBed, cleaningOk, cleaningAdded, recap, preview,
  previewDim, bathLinenAdded, setBathLinenAdded, bathLinenPersons, setBathLinenPersons, bathrobeAdded,
  setBathrobeAdded, bathrobeCount, setBathrobeCount, backToRefusingStep, allItems, missingDep,
  setMissingDep, keysReceived, cautionReturned, extinguisherTariffs, extinguisherQty, setExtinguisherQty,
  stayApplies, splitSettlement, handoverNote, setHandoverNote, sasLock, collectSalesNow,
  offerPaidSale, stayPayMode, setStayPayMode, stayLinkBlock, isOffered, toggleOffered, setOfferedKeys,
  pluginRecapNotes, arrivalTenderOpen, arrivalPayMode, setArrivalPayMode, setArrivalTenders, arrivalTenders,
  setArrivalTenderOpen, setSplitSettlement, renderDepartureRecap, pluginStepFor, stepDataFor, pluginStepValues,
  setPluginStepValue, refreshSasData, arrivalCheque, stayCheque, stored,
}) {
  if (sasWaiting) return <LoadingState py={5} />;
  if (error && !data) return <ErrorAlert message={error} />;
  if (!data) return null;

  switch (stepKey) {
    case 'intro': {
      const personsCount = Number(r.adults || 0) + Number(r.teens || 0) + Number(r.children || 0) + Number(r.babies || 0);
      return (
        <Stack spacing={1.5}>
          {/* 1. Property photo (same image as Réglages → logement). */}
          {r.propertyPhoto && (
            <Box component="img" src={r.propertyPhoto} alt={r.propertyName}
              sx={{ width: '100%', maxHeight: 180, objectFit: 'cover', borderRadius: 2 }} />
          )}
          {/* 2. Property name, centred — serif section-header role, sized up for the guest-facing intro. */}
          <Typography variant="sectionHeader" sx={{ textAlign: 'center' }}>{r.propertyName}</Typography>
          {/* 3. Client name — the intro's hero line: serif title role (component=p — no heading
              semantics inside the dialog), sized like the old h4. */}
          <Typography variant="pageTitle" component="p" sx={{ textAlign: 'center', color: 'primary.main', fontSize: '1.6rem', lineHeight: 1.15, overflowWrap: 'anywhere' }}>
            {r.firstName} {r.lastName}
          </Typography>
          {/* 4. Platform badge — exactly like the planning (outlined, platform colour). */}
          {r.platform && (
            <Box sx={{ display: 'flex', justifyContent: 'center' }}>
              <Box component="span" sx={{ px: 1, py: 0.5, border: '1.5px solid', borderColor: getPlatformColor(r.platform), color: getPlatformColor(r.platform), bgcolor: 'transparent', borderRadius: 1, fontSize: 14, fontWeight: 800, lineHeight: 1.4, whiteSpace: 'nowrap' }}>
                {formatPlatformLabel(r.platform)}
              </Box>
            </Box>
          )}
          {/* 5. Arrival + departure — planning format, left-aligned. */}
          <Stack spacing={0.75} sx={{ alignItems: 'flex-start', mt: 0.5 }}>
            <SasIntroDateRow kind="arrival" date={r.startDate} time={r.checkInTime || '15:00'} />
            <SasIntroDateRow kind="departure" date={r.endDate} time={r.checkOutTime || '10:00'} />
          </Stack>
          {/* 6. People count. */}
          <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center' }}>
            <PeopleIcon sx={{ fontSize: 20, color: 'text.secondary' }} />
            <Typography variant="body1">{personsCount} personne{personsCount > 1 ? 's' : ''}</Typography>
          </Stack>
          {mode === 'departure' && r.departureHandoverNote && (
            <Box sx={(t) => ({ mt: 1, p: 1, borderRadius: 1, bgcolor: alpha(t.palette.warning.main, 0.12), border: '1px solid', borderColor: 'warning.light' })}>
              <Typography variant="caption" sx={{ fontWeight: 700, color: 'warning.dark', display: 'block' }}>Note laissée à l'arrivée</Typography>
              <Typography variant="body2">{r.departureHandoverNote}</Typography>
            </Box>
          )}
        </Stack>
      );
    }
    case 'portal': {
      // specs/plugins/plugins-phase-1-sdk.md rule 17 — the keypad code is a SAS fact; when a plugin holds a
      // key for the stay (Sowel: code + QR, specs/guest-app/gate-access-sowel-connector.md §3.5 rules 24-25)
      // its component takes the page and keeps the keypad code as the fallback.
      const gateAvailable = Boolean(data.pluginData?.['gate-access']?.available);
      const gateSteps = (portalCode) => portalContributions.filter((c) => !c.leadsStep).map(({ key, pluginId, Component }) => (
        <Contribution key={`${pluginId}:${key}`} pluginId={pluginId}>
          <Component reservationId={r.id} available portalCode={portalCode} />
        </Contribution>
      ));
      if (portalLead) {
        const Lead = portalLead.Component;
        return (
          <Contribution pluginId={portalLead.pluginId}>
            {/* The lead shows the keypad code itself: the gate step under it does not repeat it. */}
            <Lead reservationId={r.id} portalCode={data.portalCode} gateStep={gateAvailable ? gateSteps('') : null} />
          </Contribution>
        );
      }
      return gateAvailable ? gateSteps(data.portalCode) : <SasKeypadCode portalCode={data.portalCode} />;
    }
    case 'caution':
      return (
        <Stack spacing={1.5}>
          <Typography variant="body1">Caution à percevoir : <strong>{formatCurrency(Number(r.cautionAmount || 0) > 0 ? r.cautionAmount : r.propertyDefaultCautionAmount)}</strong></Typography>
          <Typography variant="body2" color="text.secondary">Encaisser la caution (chèque / empreinte) avant de continuer.</Typography>
          {caution === 'fait' && <Chip label="Marquée comme perçue" color="success" sx={{ alignSelf: 'flex-start' }} />}
          {caution === 'reporte' && <Chip label="En attente" color="warning" sx={{ alignSelf: 'flex-start' }} />}
          {caution === 'aucune' && <Chip label="Aucune caution pour ce séjour" color="error" variant="outlined" sx={{ alignSelf: 'flex-start' }} />}
        </Stack>
      );
    case 'options': {
      const opts = (r.options || []);
      const reslist = (r.resources || []);
      return (
        <Stack spacing={1}>
          <Typography variant="body1" sx={{ fontWeight: 600 }}>Prestations réservées</Typography>
          {opts.length === 0 && reslist.length === 0 && <Typography variant="body2" color="text.secondary">Aucune.</Typography>}
          {opts.map((o, i) => {
            const count = o.displayCount ?? o.quantity;
            return <Typography key={`o${i}`} variant="body2">• {o.title}{count > 1 ? ` × ${count}` : ''}</Typography>;
          })}
          {reslist.map((o, i) => <Typography key={`r${i}`} variant="body2">• {o.name}{o.quantity > 1 ? ` × ${o.quantity}` : ''}</Typography>)}
        </Stack>
      );
    }
    case 'breakfast':
      return (
        <Stack spacing={1.5}>
          {/* Big readable hour (specs/sas/sas-breakfast-milk-and-food.md rule 4). */}
          <TimeField
            label="Heure du petit déjeuner"
            value={breakfastTime}
            onChange={(e) => setBreakfastTime(e.target.value)}
            sx={{ width: { xs: '100%', sm: 260 } }}
            slotProps={{
              htmlInput: { sx: { fontSize: '1.7rem', fontWeight: 700, textAlign: 'center' } },
            }}
          />
          <Divider />
          <Stack spacing={0.5} divider={<Divider />}>
            <CountStepper icon={<LocalCafeIcon color="action" />} label="Café" value={Number(breakfast.coffee)} onChange={(v) => setBreakfast((b) => ({ ...b, coffee: v }))} />
            <CountStepper icon={<EmojiFoodBeverageIcon color="action" />} label="Thé" value={Number(breakfast.tea)} onChange={(v) => setBreakfast((b) => ({ ...b, tea: v }))} />
            <CountStepper icon={<FreeBreakfastIcon sx={{ color: 'secondary.dark' }} />} label="Chocolat chaud" value={Number(breakfast.chocolate)} onChange={(v) => setBreakfast((b) => ({ ...b, chocolate: v }))} />
            <CountStepper icon={<LocalDrinkIcon color="action" />} label="Lait" value={Number(breakfast.milk)} onChange={(v) => setBreakfast((b) => ({ ...b, milk: v }))} />
          </Stack>
          <Typography variant="caption" sx={{ color: breakfastMismatch ? 'warning.main' : 'text.secondary', fontWeight: breakfastMismatch ? 700 : 400 }}>
            {breakfastTotal} boisson{breakfastTotal > 1 ? 's' : ''} pour {breakfastPersons} personne{breakfastPersons > 1 ? 's' : ''}
          </Typography>
          {/* Stronger separator instead of an « À manger » heading (spec rule 1). */}
          <Divider sx={{ borderBottomWidth: 3, borderColor: 'text.disabled' }} />
          <Stack spacing={0.5} divider={<Divider />}>
            <CountStepper icon={<BakeryDiningIcon color="action" />} label="Viennoiseries" value={Number(breakfastFood.pastries)} onChange={(v) => setBreakfastFood((f) => ({ ...f, pastries: v }))} />
            <CountStepper icon={<WheatIcon color="action" />} label="Céréales" value={Number(breakfastFood.cereals)} onChange={(v) => setBreakfastFood((f) => ({ ...f, cereals: v }))} />
            <CountStepper icon={<BaguetteIcon color="action" />} label="Pain (baguette)" value={Number(breakfastFood.bread)} onChange={(v) => setBreakfastFood((f) => ({ ...f, bread: v }))} step={0.5} />
          </Stack>
          <Typography variant="caption" sx={{ color: breakfastFoodMismatch ? 'warning.main' : 'text.secondary', fontWeight: breakfastFoodMismatch ? 700 : 400 }}>
            {breakfastFoodTotal} viennoiseries ou céréales pour {breakfastPersons} personne{breakfastPersons > 1 ? 's' : ''}
          </Typography>
          <TextField
            label="Note petit déjeuner (optionnel)"
            value={breakfastNote}
            onChange={(e) => setBreakfastNote(e.target.value)}
            size="small"
            multiline
            minRows={2}
            fullWidth
          />
        </Stack>
      );
    case 'linen':
      return (
        <Stack spacing={1.5}>
          {r.bedLinenAlert?.type === 'capacity' ? (
            <Typography variant="body1">Le linge de lit prévu ne couvre pas le nombre de personnes ({r.bedLinenAlert.capacity} couchage(s) pour {r.bedLinenAlert.required} pers.). <strong>Vérifier les draps avec le client.</strong></Typography>
          ) : (
            <Typography variant="body1">Le client n'a pas pris le linge de lit. <strong>Vérifier avec lui.</strong></Typography>
          )}
          <Typography variant="body2" color="text.secondary">« Pas OK » → sélectionner les éléments manquants à facturer.</Typography>
        </Stack>
      );
    case 'linenItems':
      return (
        <Stack spacing={0.5} divider={<Divider />}>
          <Typography variant="body1" sx={{ fontWeight: 600 }}>Éléments de linge manquants</Typography>
          {bedItems.length === 0 && <Typography variant="body2" color="text.secondary">Aucun tarif : à saisir dans Options &amp; ressources › Facturables au SAS.</Typography>}
          {bedItems.map((it) => <QtyRow key={it.id} item={it} qtyMap={missingBed} setQtyMap={setMissingBed} />)}
        </Stack>
      );
    case 'cleaning':
      if (mode === 'departure') {
        return (
          <Stack spacing={1}>
            <Typography variant="body1">Le ménage de fin de séjour a-t-il été fait correctement ?</Typography>
            {cleaningOk === false && data.cleaning.price != null && (
              <Typography variant="body2" color="warning.main">Ménage à facturer : {formatCurrency(data.cleaning.price)}.</Typography>
            )}
          </Stack>
        );
      }
      if (data.cleaning.included) {
        return (
          <Stack spacing={1}>
            <Typography variant="body1">✅ Le ménage est inclus.</Typography>
            {data.cleaning.guestReminder && (
              <Typography variant="body2" color="text.secondary">Rappeler au client : la vaisselle doit être faite et rangée, et les poubelles vidées.</Typography>
            )}
          </Stack>
        );
      }
      return (
        <Stack spacing={1.5}>
          <Typography variant="body1">Le ménage n'a pas été pris.</Typography>
          {data.cleaning.price != null
            ? <Typography variant="body2">Tarif ménage pour ce logement : <strong>{formatCurrency(data.cleaning.price)}</strong>. Proposer au client ?</Typography>
            : <Typography variant="body2" color="text.secondary">Aucun tarif de ménage configuré pour ce logement.</Typography>}
          {cleaningAdded && <Chip label={`Ménage ajouté (${formatCurrency(data.cleaning.price)})`} color="info" sx={{ alignSelf: 'flex-start' }} />}
        </Stack>
      );
    case 'linenOffers': {
      // specs/linen/bathrobe-stay-option.md rules 8-10 — the towels and the bathrobes on one page, one row per article offered. The price
      // of an added row is the preview's own line; a count is the server's bound, never computed here.
      const previewLine = (key) => (recap && !preview.failed ? (recap.lines || []).find((l) => l.key === key) : null);
      const priceText = (key, offer, unitText, added) => {
        const line = added ? previewLine(key) : null;
        return line && Number(line.qty) > 0 && Number(line.unitPrice) > 0
          ? `${Number(line.qty)} × ${formatCurrency(line.unitPrice)} = ${formatCurrency(line.real)}`
          : `${formatCurrency(offer.unitPrice)} ${unitText}`;
      };
      const bl = data.bathLinen || {};
      const br = data.bathrobe || {};
      return (
        <Stack divider={<Divider />} sx={{ ...previewDim }}>
          {bl.available && (
            <SasOfferRow
              title={bl.label || 'Linge de toilette'}
              priceText={priceText('bathLinen', bl, PRICE_TYPE_LABELS[bl.priceType] || '', bathLinenAdded)}
              added={bathLinenAdded}
              onToggle={() => setBathLinenAdded((v) => !v)}
              count={bathLinenPersons ?? bl.count ?? bl.defaultCount}
              max={bl.maxCount}
              defaultCount={bl.defaultCount}
              onCount={bl.maxCount > 0 ? setBathLinenPersons : undefined}
              onReset={bl.maxCount > 0 ? () => setBathLinenPersons(bl.defaultCount) : undefined}
              countLabel="Personnes"
            />
          )}
          {br.available && (
            <SasOfferRow
              title={br.label || 'Peignoir'}
              priceText={priceText('bathrobe', br, 'l’unité', bathrobeAdded)}
              added={bathrobeAdded}
              onToggle={() => setBathrobeAdded((v) => !v)}
              count={bathrobeCount ?? br.count ?? br.defaultCount}
              max={br.maxCount}
              defaultCount={br.defaultCount}
              onCount={setBathrobeCount}
              onReset={() => setBathrobeCount(br.defaultCount)}
              countLabel="Peignoirs"
            />
          )}
          {preview.error && (
            <RecapPreviewError error={preview.error} onRetry={preview.retry} onBack={backToRefusingStep} unavailable="Montant indisponible" />
          )}
        </Stack>
      );
    }
    case 'missingAsk':
      return <Typography variant="body1">Les serviettes, les peignoirs et les draps sont-ils tous là{'\u00a0'}?</Typography>;
    case 'missingItems':
      return (
        <Stack spacing={0.5} divider={<Divider />}>
          <Typography variant="body1" sx={{ fontWeight: 600 }}>Éléments manquants</Typography>
          {allItems.length === 0 && <Typography variant="body2" color="text.secondary">Aucun tarif : à saisir dans Options &amp; ressources › Facturables au SAS.</Typography>}
          {allItems.map((it) => <QtyRow key={it.id} item={it} qtyMap={missingDep} setQtyMap={setMissingDep} />)}
        </Stack>
      );
    case 'keys':
      return (
        <Stack spacing={1}>
          <Typography variant="body1">Clés du logement récupérées ?</Typography>
          {keysReceived === false && <Chip label="Clés non récupérées" color="warning" sx={{ alignSelf: 'flex-start' }} />}
        </Stack>
      );
    case 'cautionReturn':
      return (
        <Stack spacing={1.5}>
          <Typography variant="body1">Rendre la caution de <strong>{formatCurrency(r.cautionAmount)}</strong>.</Typography>
          {cautionReturned === true && <Chip label="Caution rendue" color="success" sx={{ alignSelf: 'flex-start' }} />}
          {cautionReturned === false && <Chip label="Litige / dégât — caution conservée" color="error" sx={{ alignSelf: 'flex-start' }} />}
        </Stack>
      );
    case 'extinguisher':
      return (
        <Stack spacing={1.5} sx={{ alignItems: 'center' }}>
          <Typography variant="body1" sx={{ textAlign: 'center', fontWeight: 700, fontSize: '1.15rem' }}>L'extincteur est-il en bon état ?</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center' }}>
            Si non, les frais (plomb manquant, utilisation) peuvent s'ajouter au complément de fin de séjour.
          </Typography>
        </Stack>
      );
    case 'extinguisherItems':
      return (
        <Stack spacing={1}>
          <Typography variant="body1" sx={{ fontWeight: 600 }}>Frais extincteur à facturer</Typography>
          {extinguisherTariffs.length === 0 && (
            <Typography variant="body2" color="text.secondary">Aucun tarif extincteur : à saisir dans Options &amp; ressources › Facturables au SAS.</Typography>
          )}
          <Stack divider={<Divider />}>
            {extinguisherTariffs.map((t) => (
              <QtyRow key={t.repairKey} item={{ id: t.repairKey, label: t.label, price: t.price }} qtyMap={extinguisherQty} setQtyMap={setExtinguisherQty} />
            ))}
          </Stack>
          {/* Rule 15 — the subtotal is the server's; « — » until it answered. */}
          {Object.values(extinguisherQty).some((qty) => Number(qty) > 0) && (
            <>
              <Divider />
              <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', ...previewDim }}>
                Sous-total : {recap && !preview.failed ? formatCurrency(recap.extinguisherTotal) : '—'}
              </Typography>
              {/* Loop t22 UI22-3 — a failed preview says so, with its way out, instead of « — » for ever. */}
              {preview.error && (
                <RecapPreviewError error={preview.error} onRetry={preview.retry} onBack={backToRefusingStep} unavailable="Montant indisponible" />
              )}
            </>
          )}
        </Stack>
      );
    case 'recap':
      if (mode === 'arrival') {
        // specs/sas/sas-arrival-total-server-side.md rules 15, 19-21 — every amount below is a field of the
        // server's latest preview: the lines, the totals, the one-gesture decision. A gesture flips
        // its toggle at once (local state); the money follows when the server answers, and until
        // then the last figures stay, dimmed. No figure of ours ever fills the gap.
        // specs/sas/collect-stay-payment-at-check-in.md §3.5 — the séjour gets its own block, above the
        // complement and settled independently: the two are different accounting objects, and one
        // may be deferred to the check-out while the other is collected at the door.
        const stayStep = stayApplies;
        if (!recap) {
          return preview.error
            ? <RecapPreviewError error={preview.error} onRetry={preview.retry} onBack={backToRefusingStep} />
            : <LoadingState />;
        }
        const failed = preview.failed;
        const total = recap.arrivalComplementTotal;
        const stayDue = stayStep ? recap.stayDue : 0;
        // specs/payments/single-payment-at-check-in.md §3.1 rule 1 — both sides collectible at the door, the
        // server's call on its own plan (specs/sas/sas-arrival-total-server-side.md rule 9). « Régler
        // séparément » opts out.
        const unifiedPayment = recap.unifiable && stayStep && !splitSettlement;
        const shown = (value) => (failed ? '—' : formatCurrency(value));
        const recapLineText = (l) => {
          const qty = Number(l.qty || 0);
          if (l.detail) return `${l.label} · ${l.detail} : ${shown(l.real)}`; // a gap line names its own arithmetic (arrival-complement-gap-lines rule 6)
          if (qty > 1 && Number(l.unitPrice) > 0 && !failed) return `${l.label} : ${qty} × ${formatCurrency(l.unitPrice)} = ${formatCurrency(l.real)}`;
          return `${l.label} : ${shown(l.real)}`;
        };
        const existingLines = recap.lines.filter((l) => l.group === 'existing');
        const addedLines = recap.lines.filter((l) => l.group !== 'existing');
        const offerAllLines = recap.lines.filter(canOffer);
        const settleBlocked = failed;
        const stayPaidByCheque = Boolean(stored.stay) && !(recap.stayCheque?.remaining > 0);
        return (
          <SasRecapFrame
            title={stayStep ? 'Récapitulatif — à percevoir' : 'Récapitulatif — complément à percevoir'}
            noteLabel="Note pour le départ (optionnel)"
            noteValue={handoverNote}
            onNoteChange={setHandoverNote}
            noteHelper="Affichée au check-out (SAS départ + carte planning)."
          >
            <StaySalesSection section={data?.staySales} onCollectNow={mode === 'arrival' && !sasLock ? collectSalesNow : null} onOffer={mode === 'departure' && !sasLock ? offerPaidSale : null} />
            {stayStep && recap.stayPayment?.channel === 'platform' && (
              // On a platform booking the solde is the payout the OTA wires after the stay: say so before an amount someone could tick as collected.
              <Alert severity="warning" sx={{ alignItems: 'flex-start' }}>
                Ce solde est versé par la plateforme après le séjour. À n'encaisser que si le client paie sur place.
              </Alert>
            )}
            {stayStep && !unifiedPayment && (
              <>
                <Typography variant="body1" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', ...previewDim }}>Séjour : {shown(stayDue)}</Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>Règlement du séjour</Typography>
                {/* cheque-planned-bank-date rule 10 — what a cheque paid is read-only; only what is still owed is asked. */}
                {stored.stay && <ChequeKept cheque={stored.stay} />}
                {recap.stayCheque?.remaining > 0 && <Typography variant="body2" sx={{ fontWeight: 600 }}>Reste à percevoir : {shown(recap.stayCheque.remaining)}</Typography>}
                {!stayPaidByCheque && (
                  <SasSettlementButtons value={stayPayMode} onChange={setStayPayMode} cheque={stayCheque} showDefer deferLabel="Pas maintenant" disabled={settleBlocked}>{stayLinkBlock()}</SasSettlementButtons>
                )}
                {stayPayMode === 'defer' && !stayPaidByCheque && (
                  <Typography variant="body2" color="text.secondary">Le séjour reste dû (rien n'est encaissé).</Typography>
                )}
                {stayPayMode === 'cash' && (
                  <Typography variant="body2" color="text.secondary">Encaissé en caisse interne (hors comptabilité).</Typography>
                )}
                <Divider />
              </>
            )}
            {/* specs/payments/single-payment-at-check-in.md §3.1 — the guest hands over ONE payment: the
                séjour and the complément are listed, then settled together, once. */}
            {unifiedPayment && (
              <Typography variant="body1" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums', ...previewDim }}>Séjour : {shown(stayDue)}</Typography>
            )}
            {/* specs/sas/sas-hide-settled-steps.md §3 rule 4 — when the ménage page is hidden (cleaning
                included), its client reminder is carried here so it's not lost — never on a channel that
                forbids checkout chores (specs/platforms/airbnb-no-checkout-chores.md rules 3, 8). */}
            {data.cleaning?.guestReminder && (
              <Typography variant="body2" color="text.secondary">
                Ménage inclus — rappeler au client : la vaisselle doit être faite et rangée, et les poubelles vidées.
              </Typography>
            )}
            <Box sx={{ ...previewDim, display: 'flex', flexDirection: 'column', gap: 1 }}>
              {/* Detail of what's already due (each complement line with quantity + price), instead of
                  a lump « Déjà dû ». Each line can be offered (specs/sas/sas-offer-complement-lines.md
                  §3.2) — except the taxe de séjour, which the server marks as not offerable. */}
              {existingLines.length > 0
                ? existingLines.map((l, i) => (
                  <OfferableLine
                    key={`d${l.key || i}`}
                    text={recapLineText(l)}
                    offered={l.offerable && l.key ? isOffered(offerKeyOf(l)) : false}
                    onToggle={canOffer(l) ? () => toggleOffered(offerKeyOf(l)) : undefined}
                    reason={l.reason}
                  />
                ))
                : recap.existingTotal > 0 && <Typography variant="body2">Déjà dû : <strong>{shown(recap.existingTotal)}</strong></Typography>}
              {addedLines.map((l, i) => (
                <OfferableLine
                  key={`a${l.key || i}`}
                  prefix="+ "
                  text={recapLineText(l)}
                  offered={l.offerable && l.key ? isOffered(offerKeyOf(l)) : false}
                  onToggle={canOffer(l) ? () => toggleOffered(offerKeyOf(l)) : undefined}
                  reason={l.reason}
                />
              ))}
              {/* specs/sas/offer-whole-complement.md rule 8.bis — no dialog: a note says what the gesture does, undoable until the validation. */}
              {recap.addedGuestsRemoval && isOffered(GUESTS_KEY) && (
                <Typography variant="body2" color="text.secondary">{recap.addedGuestsRemoval.text} à la validation du SAS</Typography>
              )}
            </Box>
            <Divider />
            {/* specs/design-system/ui-review-2026-10-19-operations.md rule 4 — nothing to collect reads as such, not
                as « Total : 0,00 € ». Amounts never render in serif → bold sans body. The server says
                nothing was owed before this run; the caution deferred to the departure is money still
                to come, so the badge stays away. */}
            <Box sx={{ position: 'relative' }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <Box sx={{ minWidth: 0 }}>
              {failed ? (
                <RecapPreviewError error={preview.error} onRetry={preview.retry} onBack={backToRefusingStep} />
              ) : recap.nothingToCollect && total <= 0 && stayDue <= 0 && caution !== 'reporte' ? (
                <Box><StatusBadge status="success" label="Rien à percevoir" icon={<CheckIcon sx={{ fontSize: 16 }} />} /></Box>
              ) : (total > 0 || !stayStep) && (
                <Typography variant="body1" sx={{ fontWeight: 700, fontSize: '1.15rem', fontVariantNumeric: 'tabular-nums', ...previewDim }}>
                  {stayStep ? 'Total complément' : 'Total'} : {formatCurrency(total)}
                </Typography>
              )}
                </Box>
                {/* specs/sas/offer-whole-complement.md rule 3 — beside the total, which may read « Rien à percevoir » once everything is offered. */}
                {!failed && offerAllLines.length > 0 && (
                  <OfferAllButton allOffered={allOffered(offerAllLines, isOffered)} onToggle={() => setOfferedKeys(allOfferKeys(offerAllLines), !allOffered(offerAllLines, isOffered))} />
                )}
              </Stack>
              {/* Rule 23 of collect-stay-payment — a reading aid only: each block still settles on its own buttons. */}
              {!failed && stayStep && stayDue > 0 && total > 0 && (
                <Typography variant="body1" sx={{ fontWeight: 700, fontSize: '1.15rem', fontVariantNumeric: 'tabular-nums', ...previewDim }}>
                  Total à percevoir à l'arrivée : {formatCurrency(recap.totalAtArrival)}
                </Typography>
              )}
              {/* Its 2 px are kept while idle: a re-price never moves what follows (loop t21 UI21-1). */}
              <Box sx={{ height: 2, mt: 0.5 }}>
                {preview.pending && <LinearProgress aria-label="Calcul du total" sx={{ height: 2, borderRadius: 1 }} color="secondary" />}
              </Box>
            </Box>
            {/* Rule 24 — the operator's adjustment on the fiche wins; the computed figure stays visible. */}
            {!failed && recap.adjusted && (
              <Typography variant="body2" color="text.secondary">
                Montant ajusté sur la fiche (calcul : {formatCurrency(recap.adjusted.engineAmount)})
              </Typography>
            )}
            {caution === 'fait' && <Typography variant="body2" color="success.main">Caution marquée comme perçue.</Typography>}
            {/* specs/sas/arrival-departure-sas.md rule 12 — the status shows « non traité » too (2026-10-27). */}
            {caution === 'reporte' && <Typography variant="body2" color="warning.main">Caution en attente.</Typography>}
            {caution === 'aucune' && <Typography variant="body2" color="text.secondary">Aucune caution pour ce séjour.</Typography>}
            {pluginRecapNotes.map((note) => (
              <Typography key={note} variant="body2" color="warning.main">{note}</Typography>
            ))}
            {!failed && recap.supplementOutsideComplement > 0 && (
              <Typography variant="body2" color="text.secondary">Ajouté au complément de fin de séjour : {formatCurrency(recap.supplementOutsideComplement)}</Typography>
            )}
            {unifiedPayment ? (
              <>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>Règlement</Typography>
                {!arrivalTenderOpen && (
                  <SasSettlementButtons value={arrivalPayMode} onChange={setArrivalPayMode} cheque={arrivalCheque} showPending showDefer deferLabel="Plus tard" disabled={settleBlocked} />
                )}
                {/* Loop t24 A24-2 — the lines are typed against the answer's total: after a failed recompute no line keeps the
                    older amount; they come back as the operator left them with the next answer (mixed-method-payments rule 59).
                    Loop t25 UI25-2 — and without taking the focus: only the operator's opening of the block focuses the first amount. */}
                {arrivalTenderOpen && !failed && (
                  <TenderLines dueCents={Math.round(Number(recap.totalAtArrival) * 100)} chequeError={arrivalCheque.error} onChange={setArrivalTenders} initialDraft={arrivalTenders ? arrivalTenders.draft : null} disabled={settleBlocked} autoFocus={!arrivalTenders} />
                )}
                {arrivalTenderOpen && failed && (
                  <Typography variant="body2" color="text.secondary" data-testid="tenders-unknown">À encaisser : —</Typography>
                )}
                <Button
                  size="small"
                  variant="text"
                  data-split-toggle="arrival"
                  disabled={settleBlocked}
                  sx={{ alignSelf: 'flex-start', color: 'text.secondary', minHeight: 44 }}
                  onClick={() => { setArrivalTenderOpen((v) => !v); setArrivalTenders(null); }}
                >
                  {arrivalTenderOpen ? TENDER_TEXTS.close : TENDER_TEXTS.open}
                </Button>
                {!arrivalTenderOpen && arrivalPayMode === 'defer' && (
                  <Typography variant="body2" color="text.secondary">
                    Rien n'est encaissé : le séjour reste dû et le complément est rappelé au check-out.
                  </Typography>
                )}
                {!arrivalTenderOpen && arrivalPayMode === 'pending' && (
                  <Typography variant="body2" color="text.secondary">Rien n'est encaissé : le complément reste en attente.</Typography>
                )}
                {!arrivalTenderOpen && arrivalPayMode === 'cash' && (
                  <Typography variant="body2" color="text.secondary">Encaissé en caisse interne (hors comptabilité).</Typography>
                )}
                {/* Rule 4 — the two-settlement case is real (séjour encaissé, complément reporté) and
                    must stay one tap away. */}
                <Button size="small" variant="text" sx={{ alignSelf: 'flex-start' }} onClick={() => setSplitSettlement(true)}>
                  Régler séparément
                </Button>
              </>
            ) : stored.arrival ? (
              <>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>Règlement du complément</Typography>
                <ChequeKept cheque={stored.arrival} />
                {recap.cheque?.remaining > 0 && (
                  <>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>Reste à percevoir : {shown(recap.cheque.remaining)}</Typography>
                    <SasSettlementButtons value={arrivalPayMode} onChange={setArrivalPayMode} cheque={arrivalCheque} showDefer={false} disabled={settleBlocked} />
                  </>
                )}
              </>
            ) : total > 0 && Number(r.complementPaid || 0) !== 1 && (
              <>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>Règlement du complément</Typography>
                <SasSettlementButtons value={arrivalPayMode} onChange={setArrivalPayMode} cheque={arrivalCheque} showPending showDefer disabled={settleBlocked} />
                {arrivalPayMode === 'pending' && (
                  <Typography variant="body2" color="text.secondary">Complément en attente.</Typography>
                )}
                {arrivalPayMode === 'defer' && (
                  <Typography variant="body2" color="text.secondary">Reporté au check-out (rappelé dans le SAS de départ).</Typography>
                )}
                {recap.unifiable && stayStep && splitSettlement && (
                  <Button size="small" variant="text" sx={{ alignSelf: 'flex-start' }} onClick={() => setSplitSettlement(false)}>
                    Régler en une fois
                  </Button>
                )}
              </>
            )}
          </SasRecapFrame>
        );
      }
      return renderDepartureRecap();
    default: {
      const step = pluginStepFor(stepKey);
      if (!step) return null;
      const { Component } = step;
      return (
        <Contribution pluginId={step.pluginId}>
          <Component
            data={stepDataFor(step)}
            value={pluginStepValues[stepKey]}
            onChange={setPluginStepValue(stepKey)}
            reservationId={r.id}
            onRefresh={refreshSasData}
          />
        </Contribution>
      );
    }
  }
}
