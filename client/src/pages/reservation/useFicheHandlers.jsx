import { useCallback, useRef } from 'react';
import ConflictList from '../../components/ConflictList';
import { EMPTY_CLIENT } from '../../utils/clientDraft';
import resolveDuplicateClient from '../../utils/resolveDuplicateClient';
import { computeTimeConflict } from '../../utils/reservationTimeConflict';
import { clientsApi } from '../../services/clientsApi';
import { reservationsApi } from '../../services/reservationsApi';
import { getRangeOccupancyConflictInfo } from '../../utils/reservationConflicts';
import { isQuotableStay } from '../../utils/stayDates';
import { withoutTypedAtTags } from './reservationPageHelpers';

// Client dialogs, stay composition, property change, refresh to current pricing and save refusals.
export function useFicheHandlers(ctx) {
  const {
    setCreateClientOpen, setNewClient, setClientDialogMode, form, pendingClient, selectedClient, clientDialogMode,
    setPendingClient, setSelectedClient, setClients, confirm, setForm, setClientSearchOpen, reservationId,
    editingDevisId, isBlankNewBooking, stayComposition, resetGroupDefaults, cautionAutoRef, setWelcomePackOptOut,
    setOfferedOptionIds, setCompositionChoice, stayDefaultCheckIn, stayDefaultCheckOut, stayComposed, setPluginDrafts,
    setSwitchingProperty, initialPricingContextRef, windowToday, loadPropertyContext, properties, offeredOptionIds,
    refreshTouristTax, editingReservationId, newDevisQuoteMarker, unlockPayload, setReservations, setPricingQuote,
    applyQuoteMinNights, setUseCurrentPricing, pricingQuoteRequestRef, loadResourcesAvailability,
    loadBabyBedAvailability, applyPropertyDefaultsAsync, selectedProperty, reservations, selectedProp, isClosedFiche,
    excludeReservationIdForDevis, occupiedDates, isReservationLocked, isDevisMode, buildFicheQuoteBody,
    setNightlyBreakdown, applyQuoteToForm, alert, downSm,
  } = ctx;

  // ==================== CLIENT CREATE / EDIT ====================
  const closeCreateClient = () => {
    setCreateClientOpen(false);
    setNewClient(EMPTY_CLIENT);
    setClientDialogMode('create');
  };

  const openCreateClient = () => {
    setClientDialogMode('create');
    setNewClient(EMPTY_CLIENT);
    setCreateClientOpen(true);
  };

  // Edit the attached client's record in the SAME dialog/fields as create. Prefill instantly from
  // the cached client, then refine with the full record from the API.
  const openEditClient = () => {
    if (!form.clientId && pendingClient) {
      setClientDialogMode('edit');
      setNewClient({ ...EMPTY_CLIENT, ...pendingClient });
      setCreateClientOpen(true);
      return;
    }
    if (!form.clientId) return;
    setClientDialogMode('edit');
    setNewClient({ ...EMPTY_CLIENT, ...(selectedClient || {}) });
    setCreateClientOpen(true);
    clientsApi.getClient(form.clientId).then((c) => { if (c) setNewClient({ ...EMPTY_CLIENT, ...c }); }).catch(() => {});
  };

  const handleSaveClient = async (payload) => {
    if (clientDialogMode === 'edit' && !form.clientId && pendingClient) {
      setPendingClient(pendingClient.allowDuplicate ? { ...payload, allowDuplicate: true } : payload);
      closeCreateClient();
      return;
    }

    if (clientDialogMode === 'edit' && form.clientId) {
      const updatedRow = await clientsApi.updateClient(form.clientId, payload);
      const updated = updatedRow && updatedRow.id ? updatedRow : { ...(selectedClient || {}), ...payload, id: form.clientId };
      setSelectedClient(updated);
      setClients(prev => prev.map(client => (client.id === updated.id ? updated : client)));
    } else {
      // specs/clients/clients.md rule 12 — an email or phone already known: use that client, or — a couple or a
      // family sharing one phone — create a second one anyway (rule 14).
      const resolved = await resolveDuplicateClient(payload, { api: clientsApi, confirm });
      if (resolved.cancelled) return;
      if (resolved.existing) {
        const { existing } = resolved;
        setPendingClient(null);
        setForm(prev => ({ ...prev, clientId: existing.id }));
        setClients(prev => prev.some(client => client.id === existing.id) ? prev : [...prev, existing]);
        setClientSearchOpen(false);
        closeCreateClient();
        return;
      }
      payload = resolved.payload;
      if (!reservationId && !editingDevisId) {
        // specs/clients/clients.md rule 13 — nothing is written until the stay is.
        setPendingClient(payload);
        setForm(prev => ({ ...prev, clientId: null }));
        setClientSearchOpen(false);
        closeCreateClient();
        return;
      }
      const c = await clientsApi.createClient(payload);
      setForm(prev => ({ ...prev, clientId: c.id }));
      setClients(prev => prev.some(client => client.id === c.id) ? prev : [...prev, c]);
      setClientSearchOpen(false);
    }
    closeCreateClient();
  };

  // ==================== PROPERTY MANAGEMENT ====================
  // A change of « Logement » drops the options of the previous choice: the operator confirms it on a stored fiche or devis that has some to lose.
  // A new fiche holds only the defaults its first choice put in (Logement is its first field): they are swapped without a question.
  const confirmStayChange = async () => {
    if (isBlankNewBooking) return true;
    if (!(form.selectedOptions || []).length && !(form.customOptions || []).length) return true;
    return confirm({
      title: 'Changer de logement',
      message: 'Les options choisies seront remplacées par celles du nouveau choix.',
      confirmLabel: 'Changer',
      confirmColor: 'warning',
    });
  };

  // specs/reservations/multi-property-stays.md rule 1 — « Plusieurs logements » and « Privatisation du domaine » make the fiche composed; the plugin's
  // card starts the draft of the chosen mode, the party and the dates stay, the options go back to the new mode's defaults.
  const chooseStayComposition = async (pluginId, mode) => {
    if (stayComposition && stayComposition.plugin === pluginId && (stayComposition.mode || 'privatization') === mode) return;
    if (!(await confirmStayChange())) return;
    resetGroupDefaults();
    cautionAutoRef.current = null;
    setWelcomePackOptOut(new Set());
    setOfferedOptionIds(new Set());
    setForm((prev) => ({
      ...prev, selectedOptions: [], customOptions: [], singleBeds: '', doubleBeds: '', babyBeds: '', platform: 'direct',
    }));
    setCompositionChoice((prev) => ({ plugin: pluginId, mode, seq: (prev && typeof prev.seq === 'number' ? prev.seq : 0) + 1 }));
  };

  const handleReservationPropertyChange = async (propertyId) => {
    const nextPropertyId = Number(propertyId);
    if (!nextPropertyId) return;
    const previousDefaultCheckIn = stayDefaultCheckIn;
    const previousDefaultCheckOut = stayDefaultCheckOut;
    if (stayComposed && !(await confirmStayChange())) return;
    if (stayComposed) {
      setPluginDrafts({});
      setCompositionChoice((prev) => ({ plugin: null, mode: null, seq: (prev && typeof prev.seq === 'number' ? prev.seq : 0) + 1 }));
      resetGroupDefaults();
    }
    setSwitchingProperty(true);
    try {
      // specs/tech/reservations-backend-mvc.md rule 12 — only a complete, sound stay is quoted (the server refuses
      // the rest): a « Nouveau devis » switched before its dates are typed has no quote yet, like on opening.
      const hasStayRange = isQuotableStay(form.startDate, form.endDate, { stored: initialPricingContextRef.current, today: windowToday });
      const [{ property: prop }, calc, allRes] = await Promise.all([
        loadPropertyContext(nextPropertyId, properties),
        hasStayRange ? reservationsApi.calculatePrice({
          propertyId: nextPropertyId,
          startDate: form.startDate,
          endDate: form.endDate,
          checkInTime: form.checkInTime,
          checkOutTime: form.checkOutTime,
          adults: form.adults,
          children: form.children,
          teens: form.teens,
          babyBeds: Number(form.babyBeds || 0),
          extraGuestSurchargeOffered: form.extraGuestSurchargeOffered,
          offeredOptionIds: Array.from(offeredOptionIds),
          platform: form.platform,
          touristTaxInComplement: form.touristTaxInComplement ? 1 : 0,
          autoOptionsInComplement: form.autoOptionsInComplement || [],
          refreshTouristTax,
          ...(editingReservationId ? { reservationId: editingReservationId } : {}),
          // A saved devis locks its prices while it is still valid — the server replays its stored
          // lines so this preview equals what the save will store (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 13).
          ...(editingDevisId ? { devisId: editingDevisId } : {}),
          ...newDevisQuoteMarker,
          ...unlockPayload,
        }) : null,
        reservationsApi.getReservations({ propertyId: nextPropertyId, view: 'occupancy' }),
      ]);

      // A different logement is a different pack — the refusals of the previous one mean nothing here.
      setWelcomePackOptOut(new Set());
      setReservations(allRes || []);
      setPricingQuote(calc);
      applyQuoteMinNights(calc);
      setUseCurrentPricing(false);
      // A quote of the previous logement still in flight would write its option lines back into the list cleared here
      // (rule 11): it is dropped, and the emptied offered set below asks the new logement's quote.
      pricingQuoteRequestRef.current += 1;
      setForm(prev => ({
        ...prev,
        selectedOptions: [],
        customOptions: [],
        selectedResources: [],
        singleBeds: '',
        doubleBeds: '',
        babyBeds: '',
        totalPrice: Number(calc?.totalPrice || 0),
        cautionAmount: prop?.defaultCautionAmount ?? 0,
        // specs/devis/devis-extras-parity-and-price-lock.md rule 3 — a time still at the previous logement's default takes the new one's; a time the operator chose stays.
        checkInTime: prev.checkInTime && prev.checkInTime !== previousDefaultCheckIn
          ? prev.checkInTime : (calc?.defaultCheckIn || prop?.defaultCheckIn || '15:00'),
        checkOutTime: prev.checkOutTime && prev.checkOutTime !== previousDefaultCheckOut
          ? prev.checkOutTime : (calc?.defaultCheckOut || prop?.defaultCheckOut || '10:00'),
      }));
      // specs/options/per-property-default-options.md rule 11 — the offered set belongs to the option list just
      // cleared: kept, the previous logement's « offert » defaults would make the same option free here.
      setOfferedOptionIds(new Set());

      await Promise.all([
        loadResourcesAvailability(form.startDate, form.endDate, nextPropertyId, editingReservationId || null),
        loadBabyBedAvailability(form.startDate, form.endDate, nextPropertyId, editingReservationId || null),
      ]);
      // §3.7 — re-apply defaults for the NEW property. We skip this when the user is editing an
      // existing reservation BUT switched property: per rule 30 the historical state stays frozen
      // — except the operator just reset their option list by changing property, so re-applying
      // the new property's defaults is the only sane behaviour. The `editingReservationId`
      // discriminator is intentionally NOT used here: changing property is an explicit reset.
      await applyPropertyDefaultsAsync(nextPropertyId);
    } finally {
      setSwitchingProperty(false);
    }
  };

  // ==================== CONFLICT CHECKING ====================
  const getTimeConflictState = (reservationForm) => computeTimeConflict({
    form: reservationForm,
    cleaning: selectedProperty ? (selectedProperty.cleaningHours ?? 3) : 3,
    others: editingReservationId ? reservations.filter(r => r.id !== editingReservationId) : reservations,
  });

  const getDateRangeConflictInfo = useCallback((startDate, endDate) => {
    if (!selectedProp || !startDate || !endDate || isClosedFiche) return null;
    const excludeId = editingReservationId || excludeReservationIdForDevis;
    return getRangeOccupancyConflictInfo({
      startDate,
      endDate,
      occupiedDates,
      reservations,
      excludeReservationId: excludeId,
    });
  }, [selectedProp, occupiedDates, editingReservationId, excludeReservationIdForDevis, reservations, isClosedFiche]);

  // ==================== SAVE & DELETE ====================
  const refreshToCurrentPricing = async () => {
    if (isReservationLocked) return;
    if (!editingReservationId && !isDevisMode) return;
    const proceed = await confirm({
      title: 'Actualiser les tarifs',
      message: isDevisMode
        ? 'Recalculer ce devis avec les derniers tarifs en vigueur ? Le prix saisi manuellement sera réinitialisé.'
        : 'Recalculer cette réservation avec les derniers tarifs en vigueur ? Les anciens prix restent conservés tant que la fiche n\'est pas enregistrée.',
      confirmLabel: 'Actualiser',
      cancelLabel: 'Annuler',
      confirmColor: 'warning',
    });
    if (!proceed) return;

    try {
      const calc = await reservationsApi.calculatePrice(buildFicheQuoteBody({
        lockedOptionUnits: {},
        lockedResourceUnits: {},
        forceCurrentPricing: true,
        customPrice: '',
      }));
      setPricingQuote(calc);
      applyQuoteMinNights(calc);
      setNightlyBreakdown(calc.nightlyBreakdown || []);
      setUseCurrentPricing(true);
      // Reverting to current pricing also clears any manual price override.
      setForm((prev) => applyQuoteToForm({ ...prev, customPrice: '' }, calc));
    } catch (err) {
      await alert({ title: 'Erreur', message: err.message || 'Impossible d\'actualiser les tarifs.' });
    }
  };

  // Saved: what was typed is the new reference, nothing stays flagged (specs/options/non-card-option-served-persons.md rule 23).
  const clearTypedCountFlags = () => {
    setForm((prev) => ({ ...prev, selectedOptions: withoutTypedAtTags(prev.selectedOptions) }));
    setPricingQuote((prev) => (prev ? { ...prev, typedCountAlerts: [] } : prev));
  };

  // specs/reservations/composed-stay-solo-parity.md rules 8-9 — a refusal that cannot be lifted ends on « Annuler » alone; reached from « Enregistrer et quitter » (the guard
  // hands over the leave it is carrying) it also offers « Quitter sans enregistrer ». « Annuler » leaves the fiche as it is: the guard's dialog is not asked again.
  const leaveActionRef = useRef(null);
  const refuseSave = async ({ title, message, details }) => {
    const leave = leaveActionRef.current;
    if (!leave) {
      await alert({ title, message, details });
      return;
    }
    const quit = await confirm({
      title, message, details, confirmLabel: 'Quitter sans enregistrer', cancelLabel: 'Annuler', confirmColor: 'warning',
    });
    if (quit === true) leave();
  };

  // specs/payments/payment-link-lifecycle.md rules 46, 55 — a devis saved, moved or made from this stay onto held or closed
  // nights: the stays that hold them, or the closure, each to open. True when the error was that refusal.
  const alertDevisDatesRefusal = async (err, title = 'Devis non enregistré') => {
    if (err?.code !== 'DATES_HELD' && err?.code !== 'CLOSED_DATES') return false;
    const records = err.code === 'DATES_HELD' ? err.stays : err.closures;
    await refuseSave({
      title,
      message: err.message,
      details: <ConflictList severity="error" items={(records || []).map((row) => ({ key: row.id, label: row.label, url: row.url }))} newTab={!downSm} />,
    });
    return true;
  };

  return {
    refuseSave, getDateRangeConflictInfo, getTimeConflictState, clearTypedCountFlags, alertDevisDatesRefusal,
    leaveActionRef, handleReservationPropertyChange, refreshToCurrentPricing, chooseStayComposition, openEditClient,
    openCreateClient, closeCreateClient, handleSaveClient,
  };
}
