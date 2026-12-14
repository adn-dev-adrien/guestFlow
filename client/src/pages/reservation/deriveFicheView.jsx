import { FormControl, InputLabel, Select, MenuItem, Tooltip, ToggleButtonGroup, ToggleButton } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import DescriptionIcon from '@mui/icons-material/Description';
import MailOutlineIcon from '@mui/icons-material/MailOutlined';
import PointOfSaleIcon from '@mui/icons-material/PointOfSale';
import PaymentsIcon from '@mui/icons-material/Payments';
import RequestQuoteIcon from '@mui/icons-material/RequestQuote';
import { ficheSectionCardSx, ficheSectionContentSx } from '../../components/fiche/FicheSectionCard';
import DevisValidityChip from '../../components/reservation/DevisValidityChip';
import DevisExtensionSummary from '../../components/reservation/DevisExtensionSummary';
import { isLinkAlreadyPaid } from '../../constants/paymentLinks';
import { devisApi } from '../../services/devisApi';
import { paymentsApi } from '../../services/paymentsApi';
import { reservationsApi } from '../../services/reservationsApi';
import { devisPrefillForm } from '../../utils/devisPrefill';
import { navigateBack, navigateBackWithFrom } from '../../utils/navigation';
import { midStayNoteAccess, countMidStayNotes } from '../../utils/midStayNoteAccess';
import { formatCurrency, displayDate } from '../../utils/formatters';
import { optionLineKey, resourceLineKey } from '../../utils/arrivalLineKey';
import { stayDatesMessage } from '../../utils/stayDates';
import { DEVIS_STATUS_OPTIONS, NO_ARRIVAL_LINES, NO_FROZEN_CUSTOM_IDS, SAVE_BLOCKED_REASON, SAVE_FIRST_REASON, formatDate } from './reservationPageHelpers';

// What the fiche shows once it is loaded: bounds, locks, quantities, devis handlers and the action bar.
export function deriveFicheView(ctx) {
  const {
    ledgerEditMarkerRef, isDevisMode, requestLeave, navigate, buildBackUrlWithReservationFocus, selectedProp, form,
    offeredOptionIds, pendingClient, editingReservationId, confirm, alertDevisDatesRefusal, alert, editingDevisId,
    handleSaveReservation, updateForm, onlinePayment, setReloadToken, showSuccess, reloadReservationFinance,
    reservationId, reservations, todayStr, storedLedger, isDirty, isReservationLocked, convertToDevisLockedReason,
    shownQuote, storedHeadline, storedSummary, editLock, isClosedFiche, refundedLoweredKeys, getDateRangeConflictInfo,
    initialPricingContextRef, windowToday, minNightsState, getTimeConflictState, stayDefaultCheckIn,
    stayDefaultCheckOut, quantityPersons, quantityNights, availableResources, frozenResources, showError,
    setDevisValidity, devisValidity, downSm, saveBlocked, setMidStayNoteOpen, isPlatformReservation, barActions,
    setBarDialogKey, setEmailSendOpen, setRestoring, setSettingAside, setConfirmSetAside, setCancelDialogOpen,
    handleDeleteReservation,
  } = ctx;

  const goBackToOrigin = () => {
    ledgerEditMarkerRef.current = null;
    if (isDevisMode) {
      requestLeave(() => navigateBack(navigate, '/devis'));
      return;
    }
    requestLeave(() => navigateBackWithFrom(navigate, buildBackUrlWithReservationFocus()));
  };

  // ── Devis helpers ─────────────────────────────────────────────────────────
  const handleCreateDevisFromForm = () => {
    navigate('/reservations/new?mode=devis', {
      state: {
        prefillDevis: {
          propertyId: Number(selectedProp || form.propertyId || 0) || null,
          form: devisPrefillForm(form),
          offeredOptionIds: Array.from(offeredOptionIds || []),
          // Rule 50 (R25-C1) — the client typed for this stay goes with it: nothing was written yet.
          pendingClient,
        },
      },
    });
  };

  const handleConvertToDevis = async () => {
    if (!editingReservationId) return;
    const ok = await confirm({
      title: 'Transformer en devis',
      message: 'Créer un devis à partir de cette réservation ? La réservation actuelle ne sera pas modifiée.',
      confirmLabel: 'Créer le devis',
      confirmColor: 'info',
    });
    if (!ok) return;
    try {
      const devis = await devisApi.createDevisFromReservation(editingReservationId);
      navigate(`/reservations/new?mode=devis&devisId=${devis.id}`);
    } catch (e) {
      if (await alertDevisDatesRefusal(e, 'Devis non créé')) return;
      await alert({ title: 'Erreur', message: e.message || 'Impossible de créer le devis.' });
    }
  };

  const handleOpenDevisPdf = async () => {
    if (!editingDevisId) return;
    try {
      const saved = await handleSaveReservation(() => {});
      if (!saved) return;

      const blob = await devisApi.getDevisPdfBlob(editingDevisId);
      const fileUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = fileUrl;
      link.download = `devis-${editingDevisId}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(fileUrl);
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || 'Impossible de télécharger le PDF du devis.' });
    }
  };

  // Devis status change. Moving a saved devis to "Accepté" saves the current edits, converts the devis
  // into a (persisted) reservation after confirmation, and lands on that reservation — this replaces the
  // former standalone "Passer en réservation" action. Other status changes (draft/sent) just update the
  // form. The landing reservation carries a back-target to the calendar centered on it, so "Annuler"
  // returns there.
  const handleDevisStatusChange = async (nextStatus) => {
    if (nextStatus === 'accepted' && editingDevisId) {
      const ok = await confirm({
        title: 'Accepter le devis',
        message: 'En acceptant ce devis, il sera enregistré puis converti en réservation (les dates seront bloquées). Continuer ?',
        confirmLabel: 'Convertir en réservation',
        cancelLabel: 'Annuler',
        confirmColor: 'warning',
      });
      if (!ok) return;
      try {
        // Persist current devis edits first so the reservation reflects them, then convert.
        const saved = await handleSaveReservation(() => {});
        if (!saved) return;
        let result;
        try {
          result = await devisApi.convertDevisToReservation(editingDevisId);
        } catch (e) {
          if (e?.code !== 'BEDS_OVER_CAPACITY') throw e;
          const force = await confirm({
            title: 'Lits au-delà de la capacité',
            message: e.message,
            confirmLabel: 'Forcer l\'enregistrement',
            cancelLabel: 'Annuler',
            confirmColor: 'warning',
          });
          if (!force) return;
          result = await devisApi.convertDevisToReservation(editingDevisId, { forceCapacity: true });
        }
        if (result?.reservationId) {
          // Land on the saved reservation; "Annuler"/retour goes back to the calendar centered on it.
          navigate(`/reservations/${result.reservationId}?from=${encodeURIComponent('/calendar')}`);
        } else {
          navigate('/reservations/new');
        }
      } catch (e) {
        await alert({ title: 'Erreur', message: e.message || 'Impossible de convertir le devis.' });
      }
      return;
    }
    updateForm({ status: nextStatus });
  };

  const handleCheckDepositPayment = async () => {
    try {
      const summary = await paymentsApi.pollPayments();
      const conv = (summary.results || []).find((x) => Number(x.reservationId) === Number(editingDevisId) && x.status === 'paid');
      // The link type says what was actually collected — an acompte, or the whole stay on a
      // last-minute devis (specs/payments/deposit-blocks-the-dates.md rule 12).
      const paidTitle = conv && conv.type === 'deposit' ? 'Acompte reçu ✓' : 'Paiement reçu ✓';
      if (conv && (conv.effect === 'converted' || conv.effect === 'already-converted')) {
        await alert({ title: paidTitle, message: 'Le devis a été converti en réservation (dates bloquées).' });
        navigate(`/reservations/${conv.reservationId}?from=${encodeURIComponent('/calendar')}`);
      } else if (conv) {
        await alert({ title: paidTitle, message: 'Le paiement est enregistré.' });
      } else {
        await alert({ title: 'Pas encore payé', message: 'Aucun paiement détecté pour ce devis. Lien pas encore réglé.' });
      }
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || 'Vérification impossible.' });
    }
  };

  // Online payments (specs/payments/online-payments-qonto.md §3.4): create + open the payment link for this
  // devis, then offer to poll for the payment (which converts the devis on success). What is asked
  // for — acompte or paiement intégral — is decided by the server and echoed back
  // (specs/payments/deposit-blocks-the-dates.md rules 10 + 12).
  const handleSendPaymentRequest = async () => {
    if (!editingDevisId) {
      await alert({ title: 'Devis à enregistrer', message: 'Enregistrement requis avant la demande de paiement.' });
      return;
    }
    try {
      // Persist current edits first so the link amount matches what the fiche shows
      // (the server recomputes from the SAVED devis).
      const saved = await handleSaveReservation(() => {});
      if (!saved) return;
      // The server creates/reuses the provider's link AND emails it to the client in one action.
      const r = await paymentsApi.sendPaymentRequestEmail(editingDevisId);
      const euros = formatCurrency(Number(r.amountCents || 0) / 100);
      const isDeposit = r.type === 'deposit';
      const check = await confirm({
        title: isDeposit ? 'Demande d’acompte envoyée ✓' : 'Demande de paiement envoyée ✓',
        message: `Un email avec le lien de paiement ${isDeposit ? 'de l’acompte' : 'du séjour'} (${euros}) a été envoyé à ${r.recipientEmail}. Le règlement bloquera les dates. Une fois payé : « Vérifier le paiement ».`,
        confirmLabel: 'Vérifier le paiement',
        cancelLabel: 'Fermer',
        confirmColor: 'primary',
      });
      if (check) await handleCheckDepositPayment();
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || `Impossible d’envoyer la demande de paiement (${onlinePayment?.label || 'paiement en ligne'} connecté ? email client renseigné ?).` });
      if (isLinkAlreadyPaid(e)) setReloadToken((token) => token + 1);
    }
  };

  // Online-deposit flow (specs/site/public-online-deposit.md §3 rule 8): manually send / re-send the balance
  // payment request for a reservation whose deposit was collected online but whose solde is still due.
  const handleSendBalanceRequest = async () => {
    if (!editingReservationId) return;
    try {
      // Persist current edits first so the link amount matches the solde shown on the fiche.
      const saved = await handleSaveReservation(() => {});
      if (!saved) return;
      const r = await paymentsApi.sendBalanceRequestEmail(editingReservationId);
      const euros = formatCurrency(Number(r.amountCents || 0) / 100);
      showSuccess(`Demande de solde envoyée — email avec le lien de paiement (${euros}) envoyé à ${r.recipientEmail || 'le client'}.`);
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || `Impossible d’envoyer la demande de solde (${onlinePayment?.label || 'paiement en ligne'} connecté ? email client renseigné ?).` });
      if (isLinkAlreadyPaid(e)) await reloadReservationFinance();
    }
  };

  const handleDeleteDevis = async () => {
    if (!editingDevisId) return;
    const ok = await confirm({
      title: 'Supprimer le devis',
      message: 'Supprimer ce devis ? Cette action est irréversible.',
      confirmLabel: 'Supprimer',
      confirmColor: 'error',
    });
    if (!ok) return;
    try {
      await devisApi.deleteDevis(editingDevisId);
      navigate('/devis');
    } catch (e) {
      await alert({ title: 'Erreur', message: e.message || 'Impossible de supprimer le devis.' });
    }
  };

  // Date bounds to visually block unavailable dates in native date picker.
  const otherReservations = reservationId
    ? reservations.filter((r) => r.id !== Number(reservationId)).sort((a, b) => a.startDate.localeCompare(b.startDate))
    : [...reservations].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const prevResBound = otherReservations.filter((r) => r.endDate <= (form.startDate || todayStr));
  const arrivalMin = prevResBound.length > 0 ? prevResBound[prevResBound.length - 1].endDate : todayStr;
  const departureMin = form.startDate || '';
  const nextResBound = otherReservations.filter((r) => r.startDate >= (form.endDate || ''));
  const departureMax = nextResBound.length > 0 ? nextResBound[0].startDate : '';
  // specs/payments/reservation-payment-ledger.md rules 7, 39 — the stored money (ledger and headline) until the
  // operator changes the fiche, never the live one on a locked fiche.
  const showLiveMoney = !storedLedger || (isDirty && !isReservationLocked);
  // The stay's own lock first: saving the draft would not lift it.
  const convertToDevisBlockedReason = convertToDevisLockedReason || (isDirty ? SAVE_FIRST_REASON : null);
  const headline = showLiveMoney ? shownQuote?.headline : (storedHeadline || shownQuote?.headline);
  // Rules 44-45 — while the stored ledger shows and today's quote differs from the stored money, the
  // pricing summary (desktop panel and phone sheet) is the stored one, whole: never live lines next to
  // stored totals. Without a difference the live summary already says the same.
  const showStoredSummary = !showLiveMoney && Boolean(storedSummary) && Boolean(shownQuote?.storedDrift);
  const todayIso = formatDate(new Date().getFullYear(), new Date().getMonth(), new Date().getDate());
  // A new reservation dated in the past can only be recorded by an admin who unlocks it.
  const pastNewReservation = Boolean(!reservationId && !isDevisMode && form.startDate && form.startDate < todayIso);
  const lockedSectionSx = isReservationLocked ? { opacity: 0.55, pointerEvents: 'none' } : undefined;
  const extrasWindowOpen = Boolean(isReservationLocked && editLock?.extrasEditable);
  // Rules 27, 37 — a started stay still sells while the server keeps its mid-stay window open (`extrasEditable`); only a closed fiche or
  // a closed window takes « Ajouter un produit » and the « Moment » menu away.
  const salesPanelLocked = Boolean(isClosedFiche || (editLock?.locked && !editLock?.extrasEditable));
  const arrivalLines = extrasWindowOpen ? (editLock.arrivalLines || {}) : NO_ARRIVAL_LINES;
  const frozenCustomOptionIds = extrasWindowOpen ? (editLock.frozenCustomOptionIds || []) : NO_FROZEN_CUSTOM_IDS;
  // Rule 123 — the free lines a note or a collected complement paid, whatever the window: their label stays.
  const paidCustomOptionIds = editLock?.paidCustomOptionIds || NO_FROZEN_CUSTOM_IDS;
  // specs/pricing/pricing-components.md rule 108 — the server names the offered paid lines whose money a refund gave back; they are not put back.
  const isRefundedOfferedLine = (kind, line) => {
    if (!refundedLoweredKeys.size) return false;
    if (kind === 'custom') return Boolean(line.key) && refundedLoweredKeys.has(line.key);
    return refundedLoweredKeys.has(kind === 'option' ? optionLineKey(line.optionId, line) : resourceLineKey(line.resourceId, line));
  };
  const isFrozenArrivalLine = (kind, line) => {
    if (kind === 'custom') return line.customOptionId != null && frozenCustomOptionIds.includes(Number(line.customOptionId));
    return Boolean(arrivalLines[kind === 'option' ? optionLineKey(line.optionId, line) : resourceLineKey(line.resourceId, line)]);
  };
  const dateRangeConflictInfo = getDateRangeConflictInfo(form.startDate, form.endDate);
  const datesUnavailableForProperty = Boolean(dateRangeConflictInfo);
  const datesUnavailableMessage = dateRangeConflictInfo?.message || 'Ces dates ne sont pas dispo pour ce logement.';
  const stayDatesHint = stayDatesMessage(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday });
  const minNightsWarning = minNightsState.breached
    ? `Séjour trop court: ${minNightsState.nights} nuit(s) pour un minimum saisonnier de ${minNightsState.required} nuit(s).`
    : '';
  const liveTimeConflictState = getTimeConflictState(form);
  const liveTimeConflictMessage = liveTimeConflictState.message;
  const defaultCheckInTime = stayDefaultCheckIn;
  const defaultCheckOutTime = stayDefaultCheckOut;
  const getQuantityMultiplier = (priceType) => {
    if (priceType === 'per_person') return quantityPersons;
    if (priceType === 'per_night') return quantityNights;
    if (priceType === 'per_person_per_night') return quantityPersons * quantityNights;
    return 1;
  };
  const toDisplayedQuantity = (baseQuantity, priceType) => {
    const multiplier = getQuantityMultiplier(priceType);
    const value = (Number(baseQuantity) || 0) * multiplier;
    return Number.isInteger(value) ? value : Number(value.toFixed(2));
  };
  const toBaseQuantity = (displayedQuantity, priceType) => {
    const parsed = Number(displayedQuantity);
    if (Number.isNaN(parsed)) return 0;
    const multiplier = getQuantityMultiplier(priceType);
    if (!multiplier) return parsed;
    const value = parsed / multiplier;
    return Number.isInteger(value) ? value : Number(value.toFixed(4));
  };
  const parsedTotalPrice = form.totalPrice === '' ? null : Number(form.totalPrice || 0);
  const parsedCustomPrice = form.customPrice === '' ? null : Number(form.customPrice || 0);
  const accommodationBasePriceDisplay = parsedTotalPrice !== null ? parsedTotalPrice.toFixed(2) : null;
  const accommodationDiscountedPriceDisplay = shownQuote?.accommodationAdjustedPrice != null
    ? Number(shownQuote.accommodationAdjustedPrice).toFixed(2)
    : (parsedCustomPrice !== null ? Number(parsedCustomPrice).toFixed(2) : accommodationBasePriceDisplay);
  const displayableResources = [
    ...availableResources,
    ...frozenResources.filter((frozen) => !availableResources.some((r) => Number(r.id) === Number(frozen.id))),
  ].filter((resource) => {
    const name = String(resource?.name || '').toLowerCase();
    return !(name.includes('lit') && (name.includes('bébé') || name.includes('bebe')));
  });
  const hasExtrasSection = true;
  const formSectionCardSx = ficheSectionCardSx;
  const sectionGridSx = { width: '100%', m: 0 };
  const formSectionContentSx = ficheSectionContentSx;

  const computedTitle = isDevisMode
    ? (editingDevisId ? 'Modifier le devis' : 'Nouveau devis')
    : (reservationId ? 'Modifier la réservation' : 'Nouvelle réservation');

  // Which promise this quote still carries (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 16).
  // Both the date and the expiry verdict come from the server; the fiche only picks the wording — a
  // terser one on xs, where the bar shares its row with the language toggle and the action buttons.
  // specs/design-system/ui-review-2026-10-19-operations.md rule 20 — « prolonger » announces the new price and the
  // new schedule (the server's preview) before re-issuing the quote, then reloads the fiche from it.
  const handleExtendDevis = async () => {
    let preview;
    try {
      preview = await devisApi.getDevisExtension(editingDevisId);
    } catch (e) {
      showError(e.message || 'Prolongation impossible.');
      return;
    }
    const ok = await confirm({
      title: 'Prolonger le devis',
      message: <DevisExtensionSummary preview={preview} unsavedChanges={isDirty} />,
      confirmLabel: 'Prolonger',
      confirmColor: 'primary',
    });
    if (!ok) return;
    try {
      const devis = await devisApi.extendDevis(editingDevisId);
      setDevisValidity({
        validUntil: devis.validUntil || null,
        expired: Boolean(devis.expired),
        extendable: Boolean(devis.extendable),
        converted: devis.status === 'converted',
      });
      setReloadToken((token) => token + 1);
      showSuccess(`Devis prolongé jusqu'au ${displayDate(devis.validUntil)}.`);
    } catch (e) {
      showError(e.message || 'Prolongation impossible.');
    }
  };

  const devisValidityChip = (editingDevisId && devisValidity.validUntil && !devisValidity.converted) ? (
    <DevisValidityChip
      validUntil={(!devisValidity.expired && shownQuote?.validUntil) || devisValidity.validUntil}
      expired={devisValidity.expired}
      extendable={devisValidity.extendable}
      converted={devisValidity.converted}
      compact={downSm}
      onExtend={handleExtendDevis}
    />
  ) : null;

  // specs/sas/mid-stay-notes.md §3.5 rule 17 — « Nouvelle note » en TÊTE de barre : c'est l'action la
  // plus fréquente d'un séjour en cours (le client prend une consommation au comptoir), et le bloc
  // qui la portait se trouvait à 81 % du défilement d'une fiche de 4500 px. Même règle d'affichage
  // que le bloc, partagée via `midStayNoteAccess` pour que les deux ne divergent jamais.
  const midStayNote = midStayNoteAccess({
    editingReservationId,
    isDevisMode,
    startDate: form.startDate,
    notesCount: countMidStayNotes(form.midStaySettledNotes),
    endOfStaySettled: Boolean(form.endOfStayComplementPaid) || Boolean(form.endOfStayComplementPaidCash),
    today: todayStr,
  });

  // Rule 101 (reading 2026-11-17, loop t14 UI14-1/UI14-2) — a bar action that saves first is disabled while the save refuses;
  // the phone's overflow menu prints its name with the reason beneath.
  const heldWhileRereading = (action) => (saveBlocked
    ? { ...action, tooltip: SAVE_BLOCKED_REASON, ariaLabel: `${action.label} : ${SAVE_BLOCKED_REASON}`, disabled: true }
    : { ...action, tooltip: action.tooltip || action.label });

  const actionBarBefore = isClosedFiche ? [] : [
    ...(midStayNote.visible ? [heldWhileRereading({
      icon: <PointOfSaleIcon />,
      label: 'Nouvelle note (encaissement en séjour)',
      tooltip: midStayNote.disabled ? midStayNote.reason : 'Nouvelle note (encaissement en séjour)',
      onClick: () => setMidStayNoteOpen(true),
      color: 'success',
      disabled: midStayNote.disabled,
    })] : []),
    ...(!isDevisMode && !reservationId
      ? [heldWhileRereading({ icon: <DescriptionIcon />, label: 'Créer un devis', onClick: handleCreateDevisFromForm, color: 'info' })] : []),
    // Réservation PLATEFORME → pas de devis : le tarif a été fixé par la plateforme, nous ne
    // devisons pas ce séjour. Le bouton n'a de sens que sur une réservation directe.
    ...(!isDevisMode && reservationId && !isPlatformReservation
      ? [heldWhileRereading({
          icon: <DescriptionIcon />,
          label: 'Transformer en devis',
          tooltip: convertToDevisBlockedReason || 'Transformer en devis',
          ariaLabel: convertToDevisBlockedReason ? `Transformer en devis : ${convertToDevisBlockedReason}` : 'Transformer en devis',
          onClick: handleConvertToDevis,
          color: 'info',
          // Focusable while blocked, so Tab reaches the reason in the tooltip.
          ariaDisabled: Boolean(convertToDevisBlockedReason),
        })] : []),
    ...(!isDevisMode && reservationId
      ? barActions.map((c) => {
        const BarIcon = c.Icon;
        return {
          icon: <BarIcon />, label: 'Action de plugin', tooltip: c.tooltip, color: 'info', onClick: () => setBarDialogKey(c.key),
        };
      }) : []),
    // specs/emails/email-automation.md §6.6 — manual email send on an existing reservation. Disabled
    // when the client has no email; the dialog otherwise surfaces SMTP / template errors clearly.
    ...(!isDevisMode && reservationId
      ? [{
          icon: <MailOutlineIcon />,
          tooltip: form.clientId ? 'Envoyer un email' : 'Pas de client lié',
          onClick: () => setEmailSendOpen(true),
          color: 'info',
          disabled: !form.clientId,
        }] : []),
    ...(isDevisMode ? [{
      node: (
        <FormControl size="small" sx={{ minWidth: 150 }} disabled={saveBlocked}>
          <InputLabel>Statut</InputLabel>
          <Select value={form.status || 'draft'} label="Statut" onChange={(e) => handleDevisStatusChange(e.target.value)}>
            {DEVIS_STATUS_OPTIONS.map((opt) => (
              <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
            ))}
          </Select>
        </FormControl>
      ),
    }] : []),
    ...(isDevisMode ? [{
      // Bilingual devis PDF (specs/devis/devis-english-language.md §3 rule 1 + §6.1) — FR / EN toggle
      // beside the Statut Select. Default 'fr'. Marking the form dirty is handled by `updateForm`.
      node: (
        <Tooltip title="Langue du PDF de devis">
          <ToggleButtonGroup
            size="small"
            value={form.pdfLanguage || 'fr'}
            exclusive
            onChange={(e, next) => { if (next) updateForm({ pdfLanguage: next }); }}
            aria-label="Langue du devis"
            sx={{ height: 36 }}
          >
            <ToggleButton value="fr" sx={{ px: 1.5 }}>FR</ToggleButton>
            <ToggleButton value="en" sx={{ px: 1.5 }}>EN</ToggleButton>
          </ToggleButtonGroup>
        </Tooltip>
      ),
    }] : []),
    ...(isDevisMode
      ? [heldWhileRereading({ icon: <DescriptionIcon />, label: 'Télécharger PDF', onClick: handleOpenDevisPdf, color: 'info', disabled: !editingDevisId })] : []),
    // specs/payments/online-payments-qonto.md §3.4 — generate + send the deposit payment link for this devis,
    // while a payment provider is ready (specs/plugins/plugins-phase-3a-online-payment.md rule 18).
    ...(onlinePayment && isDevisMode && editingDevisId
      ? [heldWhileRereading({ icon: <PaymentsIcon />, label: 'Envoyer la demande de paiement', onClick: handleSendPaymentRequest, color: 'success' })] : []),
    // specs/site/public-online-deposit.md §3 rule 8 — send/re-send the balance link when the deposit was
    // collected online but the solde is still due (reservation, positive balance, not yet paid).
    // Réservation PLATEFORME exclue : le solde est encaissé par la plateforme et nous est reversé,
    // on ne le réclame jamais au client — envoyer ce lien serait une double demande de paiement.
    ...(onlinePayment && !isDevisMode && editingReservationId && !isPlatformReservation
      && !form.balancePaid && Number(shownQuote?.balanceAmount || 0) > 0
      ? [heldWhileRereading({ icon: <RequestQuoteIcon />, label: 'Envoyer la demande de solde', onClick: handleSendBalanceRequest, color: 'info' })] : []),
  ];

  // specs/planning/calendar-property-parity.md rules 22, 24, 31 — « Rétablir » a duplicate set aside; the server refuses
  // when its dates were booked since or its stock is gone.
  const handleRestoreSuperseded = async () => {
    setRestoring(true);
    try {
      await reservationsApi.restoreSupersededReservation(reservationId);
      setReloadToken((token) => token + 1);
      showSuccess('Réservation rétablie.');
    } catch (e) {
      showError(e.message || 'Rétablissement impossible.');
    } finally {
      setRestoring(false);
    }
  };

  // « Écarter comme doublon » (loop r1 prod-data-2): the server picks the one stay on the same nights and refuses when there is none or several.
  const handleSetAsideAsDuplicate = async () => {
    setSettingAside(true);
    try {
      await reservationsApi.setAsideReservationAsDuplicate(reservationId);
      setConfirmSetAside(false);
      setReloadToken((token) => token + 1);
      showSuccess('Réservation écartée comme doublon.');
    } catch (e) {
      setConfirmSetAside(false);
      showError(e.message || 'Impossible d’écarter ce séjour.');
    } finally {
      setSettingAside(false);
    }
  };

  const heldWhileDirty = (action) => (isDirty
    ? { ...action, tooltip: SAVE_FIRST_REASON, ariaLabel: `${action.label} : ${SAVE_FIRST_REASON}`, ariaDisabled: true }
    : { ...action, tooltip: action.label });

  const actionBarAfter = [
    // specs/payments/payment-schedule-and-cancellation.md §3.5 rule 21 — cancelling from the fiche, for the
    // phone call that never turns into a payment. Direct channels only: a platform booking is
    // cancelled through the iCal alert flow (specs/payments/cancellation-compensation.md).
    // Audit R44-C-L2 — held while the fiche has unsaved changes, as « Transformer en devis » (#918): the stay would leave
    // and the typed edits with it, or the leave guard would offer a save the server can only refuse.
    // Rule 101 (reading 2026-11-17, loop t15 UI15-1) — and held while the fiche is re-read: they act on a stay not read back.
    ...(!isDevisMode && reservationId && !isPlatformReservation && !isClosedFiche
      ? [heldWhileRereading(heldWhileDirty({ icon: <EventBusyIcon />, label: 'Annuler le séjour', onClick: () => setCancelDialogOpen(true), color: 'error', disabled: isReservationLocked }))] : []),
    ...(!isDevisMode && reservationId
      ? [heldWhileRereading(heldWhileDirty({ icon: <DeleteIcon />, label: 'Supprimer', onClick: handleDeleteReservation, color: 'error', disabled: isReservationLocked }))] : []),
    ...(isDevisMode && editingDevisId
      ? [heldWhileRereading({ icon: <DeleteIcon />, label: 'Supprimer le devis', onClick: handleDeleteDevis, color: 'error' })] : []),
  ];

  return {
    formSectionCardSx, lockedSectionSx, formSectionContentSx, sectionGridSx, displayableResources, arrivalMin,
    departureMin, departureMax, datesUnavailableForProperty, datesUnavailableMessage, stayDatesHint, minNightsWarning,
    liveTimeConflictState, liveTimeConflictMessage, defaultCheckInTime, defaultCheckOutTime, extrasWindowOpen,
    arrivalLines, frozenCustomOptionIds, paidCustomOptionIds, toDisplayedQuantity, toBaseQuantity,
    getQuantityMultiplier, showStoredSummary, accommodationBasePriceDisplay, midStayNote, showLiveMoney,
    parsedTotalPrice, accommodationDiscountedPriceDisplay, isFrozenArrivalLine, isRefundedOfferedLine, computedTitle,
    goBackToOrigin, devisValidityChip, actionBarBefore, actionBarAfter, headline, handleRestoreSuperseded,
    handleSetAsideAsDuplicate, pastNewReservation, hasExtrasSection, salesPanelLocked,
  };
}
