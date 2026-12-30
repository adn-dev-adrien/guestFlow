import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { DATA_CHANGED_EVENT } from '../../constants/appEvents';
import { versionAfterOwnWrite } from '../../utils/ficheVersion';
import { EMPTY_CLIENT } from '../../utils/clientDraft';
import useShownBarActions from './useShownBarActions';
import { useSlot } from '../../plugins/sdk/useSlot';
import { catalogueApi } from '../../services/catalogueApi';
import { expandOptionGroups } from '../../utils/optionGroups';
import useLatestRequest from '../../hooks/useLatestRequest';
import { packKey } from '../../utils/welcomePackApply';
import { EMPTY_REFUND_REGISTER, formatDate } from './reservationPageHelpers';

// Every piece of local state and ref the reservation fiche keeps.
export function useFicheState(ctx) {
  const {
    reservationId, editingDevisId, searchParams,
  } = ctx;

  const [loading, setLoading] = useState(true);
  const [initError, setInitError] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [saving, setSaving] = useState(false);
  const [properties, setProperties] = useState([]);
  const [selectedProp, setSelectedProp] = useState('');
  const [selectedProperty, setSelectedProperty] = useState(null);
  const [reservations, setReservations] = useState([]);
  const [clients, setClients] = useState([]);
  const [clientSearch, setClientSearch] = useState('');
  const [createClientOpen, setCreateClientOpen] = useState(false);
  // Inline client display/edit (replaces the old dropdown). `selectedClient` is the source of truth
  // for the bold name; `clientSearchOpen` reveals the search to attach a DIFFERENT existing client;
  // `clientDialogMode` switches the shared ClientDialog between create and edit.
  const [selectedClient, setSelectedClient] = useState(null);
  // specs/clients/clients.md rule 13 — a client typed for a stay not saved yet: sent as `newClient` with the
  // first save, written with it, never before.
  const [pendingClient, setPendingClient] = useState(null);
  const [clientSearchOpen, setClientSearchOpen] = useState(false);
  const [clientDialogMode, setClientDialogMode] = useState('create');
  // specs/emails/email-automation.md §6.6 — opens EmailManualSendDialog from the action bar.
  const [emailSendOpen, setEmailSendOpen] = useState(false);
  // specs/payments/payment-schedule-and-cancellation.md §3.5 rule 21 — « Annuler le séjour » from the bar.
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  // specs/sas/mid-stay-notes.md §3.5 rule 17 — l'état vit ICI et non dans FinanceSection : la fenêtre
  // s'ouvre depuis deux endroits, la barre d'actions collante (point d'entrée principal) et le bloc
  // « Encaissements en séjour » plus bas dans la carte Finance.
  const [midStayNoteOpen, setMidStayNoteOpen] = useState(false);
  // specs/payments/reservation-refunds.md — the refund register is SERVER-OWNED: it never joins `form` (which is
  // the operator's editable draft), it is replaced wholesale by whatever the API returns.
  const [refundRegister, setRefundRegister] = useState(EMPTY_REFUND_REGISTER);
  // specs/plugins/plugins-phase-3b-neat.md rule 12 — what live plugins show on this stay, by plugin id
  // (Neat: the subscription under the insurance line). Server-shaped; a plugin replaces its own.
  const [pluginBlocks, setPluginBlocks] = useState({});
  // Bumped by a plugin banner that changed the reservation server-side: re-runs the page load.
  const [reloadToken, setReloadToken] = useState(0);
  // specs/pricing/pricing-components.md rule 27 — a re-read after a write of « Ventes du séjour » keeps the page on screen (no spinner, no lost
  // scroll, the admin unlock kept): the fiche is clean then, since the panel holds its writes while it is dirty.
  const quietReloadRef = useRef(false);
  // Rule 101 (reading 2026-11-16) — while that re-read is in flight the fiche is busy: fields read-only, « Enregistrer » spinning.
  // A note typed in that window was saved on a form older than the server's (the sold line dropped, or the note overwritten).
  const [rereading, setRereading] = useState(false);
  // Between the new logement showing in the select and its option list being applied, the extras take no input.
  const [switchingProperty, setSwitchingProperty] = useState(false);
  // A quiet re-read that failed keeps the page (the sale is already stored) but not the form: it stays read-only, with a retry,
  // until the fiche has read the server's version again.
  const [rereadFailed, setRereadFailed] = useState(false);
  // Rule 101 (reading 2026-11-17, loop t16 UI16-1) — a « Ventes du séjour » write on its way: its re-read follows, so what is typed
  // meanwhile would be wiped by it. The panel reports the write; the fiche holds until the re-read answers.
  const [panelWriting, setPanelWriting] = useState(false);
  // A save in flight, whichever caller started it (bar, leave dialog, note, ledger mark, devis actions): a second one is refused.
  const saveInFlightRef = useRef(false);
  // The figures on screen while a quiet re-read and its quote are on their way: the last quote, never a blank summary.
  // Display only — the clean baseline and the quote effects read `pricingQuote`.
  const [heldQuote, setHeldQuote] = useState(null);
  // Rule 31 — the sale detail the fiche read with the stay: the panel renders it without a second request.
  const [storedSaleDetail, setStoredSaleDetail] = useState(null);
  // The `updatedAt` this fiche was built on, sent back on save: the server refuses a save made on an
  // older version instead of reverting what an import, a mail or another tab wrote meanwhile.
  const loadedUpdatedAtRef = useRef(null);
  const initLoadSeqRef = useRef(0);
  // « Enregistrer quand même » : the one save that goes without the version, an explicit overwrite.
  const overwriteOnceRef = useRef(false);
  // specs/guest-app/guest-bath-session-move.md rule 8 — set while the save repeats after « Déplacer quand même ».
  const heatingMoveConfirmedRef = useRef(false);
  useEffect(() => {
    const versionedId = reservationId || editingDevisId;
    if (!versionedId) return undefined;
    const adoptOwnWrites = (event) => {
      loadedUpdatedAtRef.current = versionAfterOwnWrite(versionedId, loadedUpdatedAtRef.current, event.detail);
    };
    window.addEventListener(DATA_CHANGED_EVENT, adoptOwnWrites);
    return () => window.removeEventListener(DATA_CHANGED_EVENT, adoptOwnWrites);
  }, [reservationId, editingDevisId]);
  const [restoring, setRestoring] = useState(false);
  const [settingAside, setSettingAside] = useState(false);
  const [confirmSetAside, setConfirmSetAside] = useState(false);
  // Where a cancelled fiche keeps its « Nouveau remboursement » button, outside the disabled fieldset.
  const [refundHost, setRefundHost] = useState(null);
  const setPluginBlock = useCallback((pluginId, block) => {
    setPluginBlocks((prev) => ({ ...prev, [pluginId]: block }));
  }, []);
  // specs/reservations/domain-privatization.md §4.3 — what a plugin that composes the stay keeps while the fiche is edited, by plugin
  // id (the privatization's properties and extra beds). The draft rides every quote and save as `stayComposition`; the server
  // owns what it means. `setPluginDraft` takes a value or an updater.
  const [pluginDrafts, setPluginDrafts] = useState({});
  const setPluginDraft = useCallback((pluginId, draft) => {
    setPluginDrafts((prev) => ({ ...prev, [pluginId]: typeof draft === 'function' ? draft(prev[pluginId]) : draft }));
  }, []);
  // specs/reservations/multi-property-stays.md rule 1 — what the operator chose in « Logement »: a composition of a plugin (`plugin`, `mode`) or a
  // property (`plugin: null`). `seq` tells the plugin's card a new choice was made; the address's `?composition=` is the choice of a link.
  const [compositionChoice, setCompositionChoice] = useState(null);
  const propertyChoices = useSlot('reservation.propertyChoices');
  // specs/sas/arrival-sas-rework.md rule 19 — icons plugins put in the page bar, each opening a dialog of its own (the stay's « Mon séjour » QR).
  const barActions = useSlot('reservation.barActions');
  const [barDialogKey, setBarDialogKey] = useState(null);
  // Probed again after a re-read of the fiche and when a bar dialog opens or closes.
  const shownBarActions = useShownBarActions(barActions, reservationId, `${reloadToken}:${barDialogKey}`);
  // The last caution the composition wrote (an edited caution is never overwritten).
  const cautionAutoRef = useRef(null);
  const urlComposition = searchParams.get('composition');
  const compositionRequest = compositionChoice || (urlComposition ? { plugin: urlComposition, mode: 'privatization', seq: 'url' } : null);
  // A save the composition refused (OVER_CAPACITY, UNPLACED…): shown on the field it names, never only in a dialog.
  const [stayRefusal, setStayRefusal] = useState(null);
  useEffect(() => { setStayRefusal(null); }, [pluginDrafts]);
  // specs/reservations/terms-acceptance-record.md rules 21-22 — the CGV acceptance block, shaped by the server.
  const [cgvBlock, setCgvBlock] = useState(null);
  // specs/plugins/plugins-phase-3a-online-payment.md rule 18 — the payment buttons follow the server: null
  // while no payment provider is ready.
  const [onlinePayment, setOnlinePayment] = useState(null);
  const [refundDialogOpen, setRefundDialogOpen] = useState(false);
  // Bumped after any server-side finance mutation the live quote depends on — un remboursement, une
  // note en séjour, le report du complément en fin de séjour — pour que l'effet de devis re-tourne et
  // que le « total de séjour » et le split des compléments suivent.
  const [refundsVersion, setRefundsVersion] = useState(0);
  const [newClient, setNewClient] = useState(EMPTY_CLIENT);
  const [propertyOptions, setPropertyOptions] = useState([]);
  // Server-computed option grouping for the fiche (specs/options/option-categories.md §4.2) — `{ ungrouped,
  // groups }`, already visibility-filtered and ordered. null until a property is loaded, and on
  // payloads that predate the feature: ExtrasSection then falls back to the flat list.
  const [propertyOptionGroups, setPropertyOptionGroups] = useState(null);
  const [availableResources, setAvailableResources] = useState([]);
  // specs/plugins/plugins-phase-3c-hourly-resources.md rule 18 — the resources this stay carries that the
  // catalogue now hides (sold by the hour, plugin off), drawn read-only beside the others.
  const [frozenResources, setFrozenResources] = useState([]);
  const [pricingQuote, setPricingQuote] = useState(null);
  const pricingQuoteRef = useRef(null);
  // Loop t24 S24-3 (specs/plugins/plugins-phase-1-sdk.md rule 54 reading) — a live quote that fails: its reason with « Réessayer », the finance
  // figures dimmed as not up to date, until a quote lands. The failure is about the quote it failed over (`over`): any new quote — this
  // effect's, the save's, a reset — ends it. « Réessayer » (`quoteRetry`) keeps it while it asks; a request for an edited fiche drops it.
  const [quoteFailure, setQuoteFailure] = useState(null);
  // A live quote is on its way: what it answers (the note's live remainder, mid-stay-notes rule 22 reading of 2026-11-19) is not yet current.
  const [quotePending, setQuotePending] = useState(false);
  const [quoteRetry, setQuoteRetry] = useState(0);
  const quoteRetryRef = useRef(0);
  // What the last resource-availability read was for: the effect that follows the dates does not ask again
  // for the answer the init just got, and a new property context forgets it (specs/tech/inte-performance.md rule 23).
  const availabilityKey = useRef('');
  const babyBedKey = useRef('');
  // Out-of-order answers (audit R22-C4, C6): only the latest question of each loader reaches the fiche.
  const beginResourcesRequest = useLatestRequest();
  const beginBabyBedRequest = useLatestRequest();
  const beginClientSearch = useLatestRequest();
  const beginOccupiedRequest = useLatestRequest();
  pricingQuoteRef.current = pricingQuote;
  if (pricingQuote && heldQuote) setHeldQuote(null);
  const shownQuote = pricingQuote || heldQuote;
  const [minNightsState, setMinNightsState] = useState({ breached: false, required: 0, nights: 0 });
  const [useCurrentPricing, setUseCurrentPricing] = useState(false);
  // specs/tourist-tax/tourist-tax-freeze-past-with-refresh.md — past reservations keep a FROZEN tourist tax; this
  // flag (set by the refresh button) forces a one-off live recompute until the reservation is reloaded.
  const [touristTaxRefreshRequested, setTouristTaxRefreshRequested] = useState(false);
  const [offeredOptionIds, setOfferedOptionIds] = useState(new Set());
  // specs/options/welcome-pack-auto-options.md rule 11 — options the operator took out of the pack's hands.
  // Unticking a pack line deletes it, tag included, so the tag alone cannot remember the refusal:
  // without this set the next context change (platform, dates, guests) would put the line back.
  const [welcomePackOptOut, setWelcomePackOptOut] = useState(() => new Set());
  // The key of a composed line names its property: a pack refused at one property stays offered at the other (multi-property-stays rule 17).
  const releaseFromWelcomePack = useCallback((optionId, propertyId) => {
    const key = packKey(optionId, propertyId != null ? propertyId : null);
    setWelcomePackOptOut((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
  }, []);

  // §3.7 — cache of the current property's option defaults. Refreshed whenever `form.propertyId`
  // changes (incl. on edit-load), so `setOptionQuantity` can apply the offered flag when the
  // operator re-toggles an option ON. Map<optionId, { offered }>. Empty when no property or no
  // defaults exist (the GET fails soft → empty list). The state declaration is here (early
  // because `applyPropertyDefaultsAsync` below seeds it), but the useEffect that watches
  // `form.propertyId` lives further down — AFTER the `form` state is declared — to avoid a
  // TDZ crash in the minified prod bundle when accessing `form` before its useState ran.
  const [propertyOptionDefaults, setPropertyOptionDefaults] = useState([]);
  const propertyOptionDefaultsMap = useMemo(() => {
    const m = new Map();
    for (const d of propertyOptionDefaults) {
      m.set(Number(d.optionId), { offered: Boolean(d.offered) });
    }
    return m;
  }, [propertyOptionDefaults]);

  const [form, setForm] = useState({
    clientId: null, adults: 1, children: 0, teens: 0, babies: 0, platform: 'direct',
    status: 'draft',
    // Human-readable reservation number (specs/reservations/reservation-number-and-search.md). Generated server-side
    // on first save; editable (overridable). '' for a new reservation until the first save returns it.
    reservationNumber: '',
    bookingConflictAt: null, // online-payment date conflict (specs/site/public-online-payment.md §6)
    // specs/payments/payment-schedule-and-cancellation.md §3.5 — set once the stay was cancelled for
    // non-payment. The fiche then opens read-only: the dates are back on sale and the amounts are
    // history the accounting still reads.
    cancelledAt: null,
    // specs/planning/calendar-property-parity.md rule 22 — a duplicate set aside opens read-only, naming the stay it
    // duplicates; an admin can put it back.
    kind: 'reservation', supersededByReservationId: null, supersededByReservationNumber: null,
    singleBeds: '', doubleBeds: '', babyBeds: '',
    extraGuestSurchargeOffered: false,
    totalPrice: 0, touristTaxRate: 0, touristTaxTotal: 0, discountPercent: 0, discountTarget: 'nights', stayDiscountMode: 'percent', stayDiscountValue: '', stayDiscountLabel: '', finalPrice: 0, customPrice: '',
    depositAmount: 0, depositDueDate: '', balanceAmount: 0, balanceDueDate: '',
    // Manual deposit override (specs/payments/editable-deposit-amount.md). '' = automatic (percentage);
    // a number freezes the deposit and lets the solde absorb tariff changes.
    depositAmountOverride: '',
    // Operator-set complement amounts (specs/sas/adjustable-complement-amounts.md §3.1). '' = automatic;
    // a number freezes the bucket at what was announced to the guest.
    complementAmountOverride: '',
    complementOfferedGaps: [],
    removeAddedGuests: false,
    endOfStayOfferedLines: null,
    complementTypedAmount: null,
    endOfStayComplementAmountOverride: '',
    endOfStayComplementAmountAuto: 0,
    complementAdjustment: null,
    depositDisabled: false, // per-reservation opt-out (specs/payments/disable-deposit-per-reservation.md)
    cautionAmount: 0, cautionReceived: false, cautionReceivedDate: '', cautionReturned: false, cautionReturnedDate: '',
    notes: '', selectedOptions: [], customOptions: [], selectedResources: [], laterOptions: [], laterResources: [], checkInTime: '15:00', checkOutTime: '10:00',
    // Desired breakfast time (specs/options/breakfast-time.md); '' = use the breakfast option's default.
    breakfastTime: '',
    startDate: '', endDate: '', propertyId: null,
    // Per-item routing to Complément (spec force-item-to-complement.md). The flag is binary:
    // ON = the tourist tax lives 100 % in the Complément entry; OFF = it follows the auto
    // deposit/balance split. Per-line `inComplement` lives inside each selected* entry.
    touristTaxInComplement: false,
    // List of optionIds (auto-options only: early check-in / late check-out / ...) the user
    // wants routed to Complément. Auto-options aren't in `selectedOptions` (the engine derives
    // them from `option.autoEnabled`), so they need this parallel channel.
    autoOptionsInComplement: [],
    // specs/platforms/platform-commission-line.md — operator-entered platform commission (€), '' = none. Drives
    // the « total séjour − commission = net perçu » block on the fiche (platform reservations only).
    platformCommissionAmount: '',
    // specs/platforms/platform-per-echeance-commission.md — commission on the acompte (platform only), '' = none.
    acompteCommissionAmount: '',
    // specs/platforms/platform-payment-entry.md — brut (pins the total séjour) + virement (reconciliation), '' = unset.
    platformGrossAmount: '',
    platformPayoutAmount: '',
    // specs/tourist-tax/platform-tourist-tax-out-of-the-commission.md rule 2 — '' means « the brut carries no
    // tourist tax », which is what every reservation stored before this feature says. Never 0.
    platformTouristTaxAmount: '',
    platformOptionsAmount: '',
  });

  // §3.7 — apply per-property option defaults to a fresh form. Called from the new-reservation
  // init path AND from the property-change handler (both reset selectedOptions: []). NEVER called
  // from the edit path (the historical option set on a saved reservation must stay frozen —
  // rule 30). The function merges defaults into selectedOptions + offeredOptionIds; existing
  // entries are preserved (no duplicate, no override of operator picks).
  const applyPropertyDefaultsAsync = useCallback(async (propertyId, isCurrent = () => true) => {
    if (!propertyId) return;
    try {
      const defaults = await catalogueApi.getPropertyOptionDefaults(propertyId);
      if (!isCurrent()) return;
      const list = Array.isArray(defaults) ? defaults : [];
      // Cache the list so the toggle behaviour (setOptionQuantity) can consult it later when
      // the operator manually re-adds an option on an existing reservation.
      setPropertyOptionDefaults(list);
      if (list.length === 0) return;
      setForm((prev) => {
        const existing = new Set((prev.selectedOptions || []).map((so) => Number(so.optionId)));
        const toAdd = list
          .filter((d) => !existing.has(Number(d.optionId)))
          .map((d) => ({ optionId: Number(d.optionId), quantity: 1, totalPrice: 0, ...(d.countsAsBathrobe ? { countFollowsParty: 1 } : {}) }));
        if (toAdd.length === 0) return prev;
        return { ...prev, selectedOptions: [...(prev.selectedOptions || []), ...toAdd] };
      });
      setOfferedOptionIds((prev) => {
        const next = new Set(prev);
        for (const d of list) {
          if (d.offered) next.add(Number(d.optionId));
        }
        return next;
      });
    } catch (_) {
      // Soft fail — a defaults fetch must never block the reservation flow.
    }
  }, []);

  // The ONE way this page populates « what this logement offers »: catalogue options (with their
  // per-property price + card config), the server-computed category grouping, and the resources.
  // Every entry point goes through it — edit a reservation, edit a devis, create from the calendar
  // with dates, create blank (« Nouveau devis », Dashboard « + »), or switch the Logement select.
  // Before that, the blank path deliberately emptied the catalogue and no branch ever refilled it,
  // so a new devis showed a fiche with no option at all (specs/devis/devis-extras-parity-and-price-lock.md
  // §1 root cause 1). Returns the effective option list so callers can read an option's config
  // without re-fetching the catalogue.
  // `isCurrent` false once the load that asked is superseded: nothing is written (audit R33-C-L1).
  const loadPropertyContext = useCallback(async (propertyId, propertiesList = [], isCurrent = () => true) => {
    const numId = Number(propertyId);
    if (!numId) return { property: null, options: [] };
    // The fiche reads no pricing season: `view=stay` leaves them out (specs/tech/inte-performance.md rule 14).
    const propDetails = await catalogueApi.getProperty(numId, 'stay');
    if (!isCurrent()) return { property: null, options: [] };
    // `propDetails.options` is the property-scoped, priced, grouped list.
    const options = Array.isArray(propDetails?.options) ? propDetails.options : [];
    availabilityKey.current = '';
    babyBedKey.current = '';
    setSelectedProp(numId);
    setSelectedProperty(propDetails || propertiesList.find((p) => p.id === numId) || null);
    setPropertyOptions(options);
    setPropertyOptionGroups(expandOptionGroups(propDetails?.optionGroups, options) || null);
    if (Array.isArray(propDetails?.resources)) {
      setAvailableResources(propDetails.resources.map((r) => ({
        ...r,
        available: Number(r.available ?? r.quantity ?? 0),
      })));
    }
    return { property: propDetails, options };
  }, []);

  // specs/plugins/plugins-phase-3b-neat.md rule 22 — the options this stay carries that the catalogue now
  // hides (the insurance without Neat), drawn read-only beside the others. Returns the full list.
  const addFrozenOptions = useCallback((options, frozen) => {
    const extra = (frozen || []).filter((f) => !options.some((o) => Number(o.id) === Number(f.id)));
    if (extra.length === 0) return options;
    setPropertyOptions((prev) => [...prev, ...extra]);
    setPropertyOptionGroups((prev) => (prev ? { ...prev, ungrouped: [...(prev.ungrouped || []), ...extra] } : prev));
    return [...options, ...extra];
  }, []);

  // Validity state of the devis being edited, straight from the server (`validUntil` + `expired`).
  // Drives the action-bar chip and the price lock — the fiche decides nothing here.
  const [devisValidity, setDevisValidity] = useState({ validUntil: null, expired: false, extendable: false, converted: false });
  // specs/payments/payment-link-lifecycle.md rule 48 — the server's « Dates prises » marker of this devis or unpaid stay.
  const [datesTaken, setDatesTaken] = useState(null);

  const [babyBedAvailability, setBabyBedAvailability] = useState({ totalQuantity: 0, reserved: 0, available: null });
  const [existingReservationLocked, setExistingReservationLocked] = useState(false);
  // specs/sas/mid-stay-extras-on-locked-fiche.md rule 13 — the lock as the server decided it: whether the
  // fiche is locked, whether its extras are still editable, and the floor of each line sold at arrival.
  const [editLock, setEditLock] = useState(null);
  // specs/pricing/pricing-components.md rule 108 — the server's `refundedLoweredLines`, by line key.
  const [refundedLoweredKeys, setRefundedLoweredKeys] = useState(() => new Set());
  const [isIcalImportedBlankPrice, setIsIcalImportedBlankPrice] = useState(false);
  const [isIcalSource, setIsIcalSource] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyEntries, setHistoryEntries] = useState([]);
  const [initialSnapshot, setInitialSnapshot] = useState(null);
  // The form exactly as loaded (before any quote or edit): the clean baseline of an existing record starts here.
  const [loadedSnapshot, setLoadedSnapshot] = useState(null);
  const [miniCalendarStart, setMiniCalendarStart] = useState(formatDate(new Date().getFullYear(), new Date().getMonth(), new Date().getDate()));
  const [miniSelectionAnchor, setMiniSelectionAnchor] = useState('');
  // specs/reservations/manual-price-on-placement-change.md — the review the live quote returns when a move changed the tariff behind a manual
  // price; the placement that price was decided against (rule 4); the last placement no review questioned, and the fiche as it was
  // there, which « Annuler le changement » puts back (rule 13).
  const [manualPriceReview, setManualPriceReview] = useState(null);
  const customPriceReferenceRef = useRef(null);
  const settledPlacementRef = useRef(null);
  const preMoveSnapshotRef = useRef(null);
  const [occupiedDates, setOccupiedDates] = useState([]);
  const [excludeReservationIdForDevis, setExcludeReservationIdForDevis] = useState(null);
  const miniCenteredOnceRef = useRef(false);
  const manualDateInputChangeRef = useRef(false);
  const arrivalEditRangeRef = useRef(null);
  const miniStripDateChangeRef = useRef(false);
  const initialPricingContextRef = useRef({ propertyId: null, startDate: '', endDate: '' });
  // The arrival a new fiche opened with but no departure (a new devis, a lone `?startDate=`): rule 24 completes it once the fiche is loaded.
  const arrivalToCompleteRef = useRef('');
  const frozenOptionUnitByQuantityRef = useRef({});
  // Rule 94 reading (loop t16 VS16-1) — the `customKey`s of the free lines typed on this fiche that a save has already stored. A typed line
  // is sent `newLine` until then; once stored it is not new any more, even though the form, kept open, never learnt its row id.
  const savedCustomKeysRef = useRef(new Set());
  const frozenResourceUnitByQuantityRef = useRef({});
  const pricingQuoteRequestRef = useRef(0);
  // Leaving the page drops the quote in flight and the one waiting its quiet moment (an answer landing after the page is gone has nothing to apply it to).
  useEffect(() => () => { pricingQuoteRequestRef.current += 1; }, []);
  // The catalogue lines the live quote was asked with: what `applyQuoteToBaseline` reads to pair that quote's answer with the form. No
  // quote body is ever kept to be sent again (rule 94 reading, loop t17 UI17-1): every request builds its own at call time.
  const lastQuoteAskedLinesRef = useRef(null);
  // specs/payments/reservation-payment-ledger.md rule 7 — the STORED ledger (GET), outside the form so that
  // re-reading it never makes the fiche « modified ».
  const [storedLedger, setStoredLedger] = useState(null);
  const [storedHeadline, setStoredHeadline] = useState(null);
  const [storedSummary, setStoredSummary] = useState(null);
  // specs/payments/disable-deposit-per-reservation.md rule 13 — why « Sans acompte » is locked, as the GET last said.
  const [storedDepositDisabledLockedReason, setStoredDepositDisabledLockedReason] = useState(null);
  // specs/payments/quote-full-or-installments.md rule 2 — the server says whether the establishment asks any acompte.
  const [generalDepositOff, setGeneralDepositOff] = useState(false);
  // guest-app rule 113 a — the notes paid online the fiche neither adjusts nor puts back, served by the GET.
  const [midStayNoteLocks, setMidStayNoteLocks] = useState({});
  const [midStayNoteCheques, setMidStayNoteCheques] = useState({});
  const [storedTaxInComplementLockedReason, setStoredTaxInComplementLockedReason] = useState(null);
  // The live quote reads the stored payments afresh; the GET answers until it arrives.
  const taxInComplementLockedReason = shownQuote && shownQuote.touristTaxInComplementLockedReason !== undefined
    ? shownQuote.touristTaxInComplementLockedReason : storedTaxInComplementLockedReason;
  // specs/payments/payment-link-lifecycle.md rule 46 — null while « Transformer en devis » can be tried.
  const [convertToDevisLockedReason, setConvertToDevisLockedReason] = useState(null);
  // specs/payments/direct-installments.md — the plan of a direct reservation, as the server last sent it.
  const [installmentPlan, setInstallmentPlan] = useState(null);
  // specs/payments/quote-installments-switch.md — the saved devis's payment offer (schedule + control), as the server last sent it.
  const [quotePaymentOffer, setQuotePaymentOffer] = useState(null);
  // specs/payments/reservation-payment-ledger.md rule 23 — the ledger edit the next save carries for the history.
  const ledgerEditMarkerRef = useRef(null);

  return {
    form, setPropertyOptionDefaults, shownQuote, rereading, rereadFailed, switchingProperty, panelWriting, saving,
    pluginDrafts, pricingQuote, heldQuote, selectedProp, pendingClient, touristTaxRefreshRequested,
    setTouristTaxRefreshRequested, propertyOptions, offeredOptionIds, loading, loadedSnapshot, setLoadedSnapshot,
    initialSnapshot, isIcalImportedBlankPrice, lastQuoteAskedLinesRef, setInitialSnapshot, devisValidity,
    initialPricingContextRef, useCurrentPricing, setMiniCalendarStart, properties, setForm, selectedProperty,
    miniStripDateChangeRef, miniSelectionAnchor, setMiniSelectionAnchor, arrivalEditRangeRef, manualDateInputChangeRef,
    miniCenteredOnceRef, setMinNightsState, initLoadSeqRef, quietReloadRef, setLoading, setStoredSaleDetail,
    setRereadFailed, setHeldQuote, pricingQuoteRef, customPriceReferenceRef, settledPlacementRef, setManualPriceReview,
    setPendingClient, setPricingQuote, setPluginDrafts, setStayRefusal, setNotFound, arrivalToCompleteRef,
    setProperties, setExistingReservationLocked, setFrozenResources, loadPropertyContext, setReservations,
    setExcludeReservationIdForDevis, setOfferedOptionIds, loadedUpdatedAtRef, setDatesTaken, setEditLock,
    setRefundedLoweredKeys, addFrozenOptions, setRefundRegister, setPluginBlocks, setCgvBlock, setOnlinePayment,
    setStoredLedger, setStoredHeadline, setStoredSummary, setStoredDepositDisabledLockedReason, setGeneralDepositOff,
    setMidStayNoteLocks, setMidStayNoteCheques, setStoredTaxInComplementLockedReason, setConvertToDevisLockedReason, setInstallmentPlan, setQuotePaymentOffer,
    setIsIcalImportedBlankPrice, setIsIcalSource, setUseCurrentPricing, frozenOptionUnitByQuantityRef,
    savedCustomKeysRef, frozenResourceUnitByQuantityRef, setDevisValidity,
    applyPropertyDefaultsAsync, setInitError, setRereading, reloadToken, beginResourcesRequest, availabilityKey,
    setAvailableResources, excludeReservationIdForDevis, beginBabyBedRequest, babyBedKey, setBabyBedAvailability,
    beginClientSearch, setClients, selectedClient, clientSearchOpen, clientSearch, setSelectedClient, clients,
    beginOccupiedRequest, setOccupiedDates, manualPriceReview, preMoveSnapshotRef, quotePending, quoteRetryRef,
    quoteRetry, setQuoteFailure, setQuotePending, pricingQuoteRequestRef, refundsVersion, quoteFailure,
    setPropertyOptions, compositionChoice, cautionAutoRef, babyBedAvailability, propertyOptionDefaults, setPluginDraft,
    releaseFromWelcomePack, propertyOptionDefaultsMap, welcomePackOptOut, setWelcomePackOptOut, availableResources,
    setCreateClientOpen, setNewClient, setClientDialogMode, clientDialogMode, setClientSearchOpen,
    setCompositionChoice, setSwitchingProperty, reservations, occupiedDates, overwriteOnceRef, setReloadToken,
    ledgerEditMarkerRef, heatingMoveConfirmedRef, existingReservationLocked, setCancelBusy, setCancelDialogOpen,
    saveInFlightRef, setSaving, setRefundsVersion, setRefundDialogOpen, setHistoryLoading, setHistoryEntries,
    historyOpen, historyEntries, setHistoryOpen, notFound, initError, onlinePayment, storedLedger,
    convertToDevisLockedReason, storedHeadline, storedSummary, editLock, refundedLoweredKeys, minNightsState,
    frozenResources, setMidStayNoteOpen, barActions, shownBarActions, setBarDialogKey, setEmailSendOpen, setRestoring, setSettingAside,
    setConfirmSetAside, propertyOptionGroups, miniCalendarStart, refundHost, midStayNoteOpen, refundRegister,
    refundDialogOpen, installmentPlan, quotePaymentOffer, storedDepositDisabledLockedReason, generalDepositOff,
    taxInComplementLockedReason, midStayNoteLocks, midStayNoteCheques, pluginBlocks, setPluginBlock, propertyChoices,
    isIcalSource, datesTaken, barDialogKey, stayRefusal, historyLoading, restoring, settingAside, confirmSetAside,
    compositionRequest, setClientSearch, cgvBlock, storedSaleDetail, setPanelWriting, setQuoteRetry, setRefundHost,
    createClientOpen, newClient, emailSendOpen, cancelDialogOpen, cancelBusy,
  };
}
