import { useEffect, useRef } from 'react';
import useComposedOptionDefaults from '../../hooks/useComposedOptionDefaults';
import { reservationsApi } from '../../services/reservationsApi';
import { releaseWelcomePackLine } from '../../utils/welcomePackApply';
import { isBathrobeOption } from '../../utils/optionTypedCount';
import {
  buildInitialGrid as buildInitialCardGrid, isDailyCard, reconcileGrid as reconcileCardGrid
} from '../../utils/cardOccurrences';
import { STAY_SCOPE } from './reservationPageHelpers';

// Bed capacities, option defaults and the option setters of the form.
export function useFicheOptions(ctx) {
  const {
    stayComposed, composedGroups, composedStayCatalogue, composedDetail, composedLeadId, editingReservationId,
    editingDevisId, compositionChoice, setForm, loading, cautionAutoRef, form, selectedProperty, babyBedAvailability,
    propertyOptionDefaults, propertyOptions, selectedProp, updateForm, alert, composedDefaultOf, stayComposition,
    setPluginDraft, releaseFromWelcomePack, propertyOptionDefaultsMap, setOfferedOptionIds, pricingQuote,
    offeredOptionIds, welcomePackOptOut, setWelcomePackOptOut,
  } = ctx;

  // Rule 17 — a group's defaults are its pre-selection when it appears (a new fiche, a ticked property, another mode), and only then.
  const { reset: resetGroupDefaults } = useComposedOptionDefaults({
    composed: stayComposed,
    groups: composedGroups,
    stayDefaults: composedStayCatalogue ? composedStayCatalogue.defaultOptionIds || [] : [],
    mode: (composedDetail && composedDetail.mode) || 'privatization',
    leadId: composedLeadId,
    freezeFirstGroups: Boolean(editingReservationId || editingDevisId) && !(compositionChoice && compositionChoice.plugin),
    resetKey: `${editingReservationId || ''}:${editingDevisId || ''}`,
    setForm,
  });

  // Rule 19 — the caution of a composed fiche is the sum the server answers for the properties included, unless the operator typed another.
  const composedCaution = composedDetail && composedDetail.cautionAmount != null ? Number(composedDetail.cautionAmount) : null;
  useEffect(() => {
    if (!stayComposed || composedCaution == null || loading) return;
    const ref = cautionAutoRef.current;
    const write = () => {
      cautionAutoRef.current = { written: composedCaution, seen: composedCaution };
      setForm((prev) => ({ ...prev, cautionAmount: composedCaution }));
    };
    if (ref === null) {
      // A stored fiche keeps its caution until the composition changes; a new one starts from the server's sum.
      if (editingReservationId || editingDevisId) cautionAutoRef.current = { written: Number(form.cautionAmount || 0), seen: composedCaution };
      else write();
      return;
    }
    if (ref.seen === composedCaution) return;
    if (Number(form.cautionAmount || 0) !== ref.written) { ref.seen = composedCaution; return; }
    write();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [composedCaution, stayComposed, loading]);


  // ==================== CAPACITY & PRICING CALCULATIONS ====================
  const maxSingleBeds = selectedProperty ? Number(selectedProperty.singleBeds ?? 0) : null;
  const maxDoubleBeds = selectedProperty ? Number(selectedProperty.doubleBeds ?? 0) : null;
  const maxGuestsAllowed = selectedProperty ? Number(selectedProperty.maxGuests ?? 0) : null;
  const maxBabiesAllowed = selectedProperty ? Number(selectedProperty.maxBabies ?? 0) : null;

  const bedsEntered = form.singleBeds !== '' || form.doubleBeds !== '' || form.babyBeds !== '';
  const adultsCount = Number(form.adults) || 0;
  const childrenCount = Number(form.children) || 0;
  const teensCount = Number(form.teens) || 0;
  const babiesCount = Number(form.babies) || 0;
  // ONE total for everyone over 2, babies apart (specs/reservations/property-capacity-single-total.md §3).
  // Mirrors server/src/domains/reservations/utils/capacity.js for the inline warning only — the server decides.
  const guestsCount = adultsCount + childrenCount + teensCount;
  // maxGuests 0 = capacity not configured (guard off); maxBabies 0 = no babies accepted (enforced).
  // A composed stay is placed property by property by the server, never against the fiche's one logement.
  const exceedsGuestsCapacity = !stayComposed && Boolean(maxGuestsAllowed) && guestsCount > maxGuestsAllowed;
  const exceedsBabiesCapacity = !stayComposed && maxBabiesAllowed !== null && babiesCount > maxBabiesAllowed;
  const reservationBedCapacity = (Number(form.singleBeds) || 0) + (Number(form.doubleBeds) || 0) * 2;
  const exceedsSingleBedsLimit = !stayComposed && maxSingleBeds !== null && form.singleBeds !== '' && Number(form.singleBeds) > maxSingleBeds;
  const exceedsDoubleBedsLimit = !stayComposed && maxDoubleBeds !== null && form.doubleBeds !== '' && Number(form.doubleBeds) > maxDoubleBeds;

  const babyAvailableNumber = babyBedAvailability.available === null ? null : Number(babyBedAvailability.available || 0);
  // specs/options/baby-bed-count-independent.md rule 1 — the counter needs a property that accepts babies and reaches cots at all.
  const babyBedsOffered = Boolean(maxBabiesAllowed) && (babyBedAvailability.available === null || Number(babyBedAvailability.totalQuantity || 0) > 0);
  const maxBabyBedsByRule = babyAvailableNumber;
  const selectedBabyBeds = Number(form.babyBeds || 0);
  const childrenSleepingInBabyBeds = Math.max(0, selectedBabyBeds - babiesCount);
  const childrenSleepingInRegularBeds = Math.max(0, childrenCount - childrenSleepingInBabyBeds);
  const exceedsGuestCapacity = exceedsGuestsCapacity || exceedsBabiesCapacity;
  const requiredRegularBeds = adultsCount + teensCount + childrenSleepingInRegularBeds;
  const bedsCapacityMismatch = bedsEntered && reservationBedCapacity < requiredRegularBeds;
  const remainingBabyBeds = babyAvailableNumber === null
    ? null
    : Math.max(0, babyAvailableNumber - selectedBabyBeds);

  // specs/reservations/reservation-option-immutability.md rule 4 — the "forced ON / Inclus" property-default
  // display applies ONLY when creating a new reservation. In edit mode an existing reservation is
  // frozen: its options render exactly as it carries them, so we never force a property default it
  // does not already have. (This reverses the former rule 4.bis, which forced the option on every
  // reservation of the property, including pre-default-era ones.)
  const propertyDefaultOptionIds = new Set(propertyOptionDefaults.map((d) => Number(d.optionId)));
  // specs/tourist-tax/tourist-tax-included-services-deduction.md rule 4 — a service INCLUDED IN THE RATE (a
  // property default marked « offerte ») is not optional: it is sold inside the night, it leaves the
  // tourist-tax base, and its Switch reads ON and disabled. In EDIT mode the lock is limited to the
  // lines the reservation actually carries — one it never had stays a normal off Switch, or the
  // fiche would force an option onto a booking that predates the default
  // (specs/reservations/reservation-option-immutability.md rules 3-4, unchanged).
  const lockedIncludedOptionIds = (() => {
    // A composed stay locks per property group (the group's own « Comprise » lines), never by the lead's defaults.
    if (stayComposed) return new Set();
    const offeredDefaults = propertyOptionDefaults
      .filter((d) => d.offered)
      .map((d) => Number(d.optionId));
    if (!editingReservationId) return new Set(offeredDefaults);
    const carried = new Set((form.selectedOptions || []).map((so) => Number(so.optionId)));
    return new Set(offeredDefaults.filter((id) => carried.has(id)));
  })();
  const bedLinenForcedOptionIds = editingReservationId || stayComposed
    ? new Set()
    : new Set(
        propertyOptions
          .filter((opt) => Number(opt.countsAsBedLinen || 0) === 1 && propertyDefaultOptionIds.has(opt.id))
          .map((opt) => opt.id),
      );

  // specs/linen/bed-config-in-linen-card.md §3 rules 2 + 10 — bed inputs live inside the FIRST
  // enabled `countsAsBedLinen = 1` option card. The boolean drives the rendering on both
  // sides: `GuestsBedsSection` no longer renders bed inputs at all, and `ExtrasSection`
  // mounts the bed-inputs sub-block exactly once, under the card whose id matches
  // `firstEnabledBedLinenOptionId`. An option that's "forced on" by a property default
  // counts as enabled even if it's not (yet) in `form.selectedOptions`.
  const firstEnabledBedLinenOptionId = (() => {
    // multi-property-stays rule 4 — a composed fiche asks no single/double bed counts, for any property.
    if (stayComposed) return null;
    for (const opt of propertyOptions) {
      if (Number(opt.countsAsBedLinen || 0) !== 1) continue;
      const sel = form.selectedOptions.find((so) => so.optionId === opt.id);
      const explicitlyEnabled = Boolean(sel && Number(sel.quantity) > 0);
      if (explicitlyEnabled || bedLinenForcedOptionIds.has(opt.id)) return opt.id;
    }
    return null;
  })();
  const bedLinenOptionEnabled = firstEnabledBedLinenOptionId !== null;

  // specs/options/baby-bed-count-independent.md rule 5 — the counter is hidden on a party with no baby and no child, and hidden means zero;
  // it is the only party change that moves the count. A move of the dates onto a range with no cot left keeps the fiche's number, and the
  // save says why it is refused (specs/tech/reservations-backend-mvc.md rule 17).
  const hadUnderAgeRef = useRef(false);
  useEffect(() => {
    const hasUnderAge = babiesCount + childrenCount > 0;
    if (hadUnderAgeRef.current && !hasUnderAge && Number(form.babyBeds || 0) > 0) {
      setForm(prev => ({ ...prev, babyBeds: 0 }));
    }
    hadUnderAgeRef.current = hasUnderAge;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.babies, form.children]);

  const handleSuggestBeds = async () => {
    if (!selectedProp) return;
    try {
      const suggestion = await reservationsApi.suggestBeds({
        propertyId: Number(selectedProp),
        adults: Number(form.adults) || 0,
        children: Number(form.children) || 0,
        teens: Number(form.teens) || 0,
        babies: Number(form.babies) || 0,
      });

      updateForm({
        singleBeds: Number(suggestion.singleBeds || 0),
        doubleBeds: Number(suggestion.doubleBeds || 0),
      });
    } catch (err) {
      await alert({ title: 'Suggestion impossible', message: err.message || 'Impossible de suggérer les lits pour ce logement.' });
    }
  };

  // ==================== OPTIONS & RESOURCES ====================
  // specs/reservations/multi-property-stays.md rule 15 — a line of a composed stay is the line of one article on one property: `propertyId`
  // undefined means « any » (a one-property fiche); a line stored before the change names no property and belongs to the lead's group.
  // composed-stay-shared-options rule 3 — `STAY_SCOPE` names the line of an article bought for the whole stay (no property).
  const lineIs = (line, optionId, propertyId) => Number(line.optionId) === Number(optionId)
    && (propertyId === undefined
      || (propertyId === STAY_SCOPE ? Boolean(line.stayWide) : (!line.stayWide && Number(line.propertyId ?? composedLeadId) === Number(propertyId))));
  // What a NEW line of a composed stay carries to say where it is sold.
  const placementOf = (propertyId, optionId, { withOffered = false } = {}) => {
    if (propertyId === undefined) return {};
    if (propertyId === STAY_SCOPE) return { stayWide: true };
    return { propertyId: Number(propertyId), ...(withOffered ? { offered: Boolean(composedDefaultOf(propertyId, optionId)?.offered) } : {}) };
  };
  // composed-stay-shared-options rules 12-13, 16 — the doubles / singles / cots the operator types for ONE property ride its row of the composition draft; null puts it back
  // to the server's suggestion. Typing cots clears the server's « Ramené à N » note about the previous number.
  const setPropertyBeds = (propertyId, patch) => {
    if (!stayComposition) return;
    setPluginDraft(stayComposition.plugin, (draft) => (draft ? {
      ...draft,
      properties: (draft.properties || []).map((row) => (Number(row.propertyId) === Number(propertyId) ? { ...row, ...patch, ...('babyBeds' in patch ? { babyBedsNote: null } : {}) } : row)),
    } : draft));
  };
  // composed-stay-solo-parity rule 5quater — « Offert » on the extra-guest surcharge of ONE property rides its row of the composition draft.
  const setPropertySurchargeOffered = (propertyId, offered) => setPropertyBeds(propertyId, { extraGuestSurchargeOffered: Boolean(offered) });
  const setOptionQuantity = (optionId, quantity, propertyId) => {
    // Snapshot the transition outcome so we can react to it OUTSIDE of the setForm updater
    // (e.g. mirror the property's `offered` default into offeredOptionIds). React forbids
    // calling another setState inside an updater function — track the side effect here.
    let didAdd = false;
    let didReleasePack = false;
    setForm(prev => {
      const parsed = Number(quantity);
      const normalizedQty = Number.isNaN(parsed) ? 0 : Math.max(0, parsed);
      // specs/options/welcome-pack-auto-options.md rule 11 — the operator just took ownership of this
      // option: the pack stops managing it (no removal on a platform change, no rebuild).
      const selected = releaseWelcomePackLine(prev.selectedOptions, optionId, propertyId);
      if (selected !== prev.selectedOptions) didReleasePack = true;
      const exists = selected.find(so => lineIs(so, optionId, propertyId));
      let newOpts;
      if (normalizedQty <= 0) {
        newOpts = selected.filter(so => !lineIs(so, optionId, propertyId));
      } else if (exists) {
        newOpts = selected.map(so =>
          lineIs(so, optionId, propertyId) ? { ...so, quantity: normalizedQty } : so
        );
      } else {
        // Absent → present transition. Mark for the offered-mirror side effect below.
        didAdd = true;
        // The bathrobe's count is the server's (its default follows the party): a line added is untouched.
        const bathrobe = isBathrobeOption((propertyOptions || []).find((o) => Number(o.id) === Number(optionId)));
        newOpts = [...selected, {
          optionId, quantity: normalizedQty, totalPrice: 0, ...(bathrobe ? { countFollowsParty: 1 } : {}), ...placementOf(propertyId, optionId, { withOffered: true }),
        }];
      }
      return { ...prev, selectedOptions: newOpts };
    });
    // §3.7 fix — when the operator toggles an option BACK ON on an existing reservation,
    // inherit the offered flag from the property's default. Without this, the option keeps
    // whatever the offeredOptionIds had at load time, ignoring the property contract.
    // Only fires on a fresh add AND when a default actually exists for this option — no
    // default → leave the historical state alone.
    if (didReleasePack) releaseFromWelcomePack(optionId, propertyId);
    // A composed line carries its own « offered » (set above, from its property's default): the page-wide set is for a one-property fiche.
    if (didAdd && propertyId === undefined) {
      const def = propertyOptionDefaultsMap.get(Number(optionId));
      if (def) {
        setOfferedOptionIds((prev) => {
          const next = new Set(prev);
          if (def.offered) next.add(Number(optionId));
          else next.delete(Number(optionId));
          return next;
        });
      }
    }
  };

  // Option-driven planning cards (specs/options/option-planning-card.md §3.2). Set the working occurrence
  // grid ({date,time,slot,checked}[]) on a card-option's selected line. Adds the line if absent.
  const setOptionCardOccurrences = (optionId, occurrences, propertyId) => {
    let didReleasePack = false;
    setForm((prev) => {
      // Rule 11 again: editing the occurrences is an operator act, so the line leaves the pack's hands.
      const selected = releaseWelcomePackLine(prev.selectedOptions || [], optionId, propertyId);
      if (selected !== (prev.selectedOptions || [])) didReleasePack = true;
      const exists = selected.some((so) => lineIs(so, optionId, propertyId));
      const next = exists
        ? selected.map((so) => (lineIs(so, optionId, propertyId) ? { ...so, cardOccurrences: occurrences } : so))
        : [...selected, { optionId: Number(optionId), quantity: 1, totalPrice: 0, cardOccurrences: occurrences, ...placementOf(propertyId, optionId) }];
      return { ...prev, selectedOptions: next };
    });
    if (didReleasePack) releaseFromWelcomePack(optionId, propertyId);
  };
  // Nights of the stay, used for the « ×N j. » hint on per-night options. A fiche can now show its
  // options BEFORE the dates are entered (« Nouveau devis » lands on a dateless form), so an invalid
  // range must read 1, not NaN.
  const quantityNights = (() => {
    const span = Math.round((new Date(form.endDate) - new Date(form.startDate)) / 86400000);
    return Number.isFinite(span) ? Math.max(1, span) : 1;
  })();
  const quantityPersons = (Number(form.adults) || 1) + (Number(form.children) || 0) + (Number(form.teens) || 0);

  // How many people a per-person card option actually serves (specs/options/card-option-served-persons.md
  // §3.2 rule 7). Same welcome-pack release as the occurrence grid: adjusting the covers is an
  // operator act, so the line leaves the pack's hands. The server clamps the value and decides what
  // to persist — this only carries the intent.
  //
  // specs/options/non-card-option-served-persons.md rules 8, 19, 23 and 26 — the same intent for a non-card
  // option, and for its nights. Equal to the party or the stay, the number is dropped: the line follows
  // them again, which is also what the circular-arrows button does. A line already flagged keeps its
  // reference, so retyping another number leaves it flagged.
  const setOptionTypedCount = (optionId, kind, count, propertyId) => {
    const column = kind === 'nights' ? 'cardNights' : 'cardPersons';
    const tag = kind === 'nights' ? 'typedAtNights' : 'typedAtParty';
    const current = kind === 'nights' ? quantityNights : quantityPersons;
    const flagged = (pricingQuote?.typedCountAlerts || [])
      .some((alert) => alert.optionId === Number(optionId) && alert.kind === kind);
    const isCard = Boolean((propertyOptions || []).find((o) => Number(o.id) === Number(optionId))?.showsPlanningCard);
    const value = Math.max(1, Math.floor(Number(count)) || 1);
    let didReleasePack = false;
    setForm((prev) => {
      const selected = releaseWelcomePackLine(prev.selectedOptions || [], optionId, propertyId);
      if (selected !== (prev.selectedOptions || [])) didReleasePack = true;
      const exists = selected.some((so) => lineIs(so, optionId, propertyId));
      const base = exists
        ? selected
        : [...selected, { optionId: Number(optionId), quantity: 1, totalPrice: 0, ...placementOf(propertyId, optionId) }];
      const next = base.map((so) => {
        if (!lineIs(so, optionId, propertyId)) return so;
        const { [column]: dropped, [tag]: previousTag, servedPersons, servedNights, ...line } = so;
        return {
          ...line,
          ...(isCard ? {} : { quantity: 1 }),
          ...(value === current ? {} : { [column]: value }),
          ...(flagged ? (previousTag != null ? { [tag]: previousTag } : {}) : { [tag]: current }),
        };
      });
      return { ...prev, selectedOptions: next };
    });
    if (didReleasePack) releaseFromWelcomePack(optionId, propertyId);
  };
  const setOptionCardPersons = (optionId, persons, propertyId) => setOptionTypedCount(optionId, 'persons', persons, propertyId);

  // specs/linen/bathrobe-stay-option.md rules 4, 5, 7bis — the stay's bathrobes: the field holds the stay part, the line's quantity adds
  // the bath sessions' units. The default (adults + teens) is the server's: a count equal to it, or none, follows the party again.
  const setOptionStayCount = (optionId, count, propertyId) => {
    const stay = Math.max(0, Math.floor(Number(count)) || 0);
    const flagged = (pricingQuote?.typedCountAlerts || [])
      .some((alert) => alert.optionId === Number(optionId) && alert.kind === 'persons');
    setForm((prev) => {
      const line = (prev.selectedOptions || []).find((so) => lineIs(so, optionId, propertyId));
      const sessions = Number(line?.sessionsCount) || 0;
      if (stay + sessions <= 0) {
        return { ...prev, selectedOptions: (prev.selectedOptions || []).filter((so) => !lineIs(so, optionId, propertyId)) };
      }
      const follows = stay > 0 && stay === Number(line?.countDefault);
      const base = line
        ? prev.selectedOptions
        : [...(prev.selectedOptions || []), { optionId: Number(optionId), quantity: 1, totalPrice: 0, ...placementOf(propertyId, optionId, { withOffered: true }) }];
      const next = base.map((so) => {
        if (!lineIs(so, optionId, propertyId)) return so;
        const { typedAtParty: previousTag, ...rest } = so;
        return {
          ...rest,
          quantity: stay + sessions,
          stayCount: stay,
          countFollowsParty: follows ? 1 : 0,
          ...(follows ? {} : { typedAtParty: flagged && previousTag != null ? previousTag : quantityPersons }),
        };
      });
      return { ...prev, selectedOptions: next };
    });
  };
  const setOptionFollowsParty = (optionId, propertyId) => {
    setForm((prev) => ({
      ...prev,
      selectedOptions: (prev.selectedOptions || []).map((so) => {
        if (!lineIs(so, optionId, propertyId)) return so;
        const { typedAtParty, ...rest } = so;
        // After arrival nothing follows the party: the server takes this as the count typed at the default, so the default is sent too.
        const defaulted = Number(rest.countDefault) > 0
          ? { stayCount: Number(rest.countDefault), quantity: Number(rest.countDefault) + (Number(rest.sessionsCount) || 0) }
          : {};
        return { ...rest, ...defaulted, countFollowsParty: 1 };
      }),
    }));
  };

  // specs/options/non-card-option-served-persons.md rule 31 — what the mid-stay note's « Annuler » puts back, whole:
  // the lines with their grids and typed counts, plus what removing or re-adding a line moves elsewhere
  // (the offered set, the bed counters of a bed-linen option, the welcome pack's refusals).
  const captureOptionsState = () => ({
    selectedOptions: JSON.parse(JSON.stringify(form.selectedOptions || [])),
    offeredOptionIds: Array.from(offeredOptionIds),
    welcomePackOptOut: Array.from(welcomePackOptOut),
    singleBeds: form.singleBeds,
    doubleBeds: form.doubleBeds,
  });
  const restoreOptionsState = (state) => {
    setForm((prev) => ({
      ...prev, selectedOptions: state.selectedOptions, singleBeds: state.singleBeds, doubleBeds: state.doubleBeds,
    }));
    setOfferedOptionIds(new Set(state.offeredOptionIds));
    setWelcomePackOptOut(new Set(state.welcomePackOptOut));
  };

  const setOptionEnabled = (optionId, enabled, propertyId) => {
    const existing = form.selectedOptions.find((so) => lineIs(so, optionId, propertyId));
    const catalogOpt = (propertyOptions || []).find((o) => Number(o.id) === Number(optionId));
    if (enabled) {
      setOptionQuantity(optionId, Math.max(1, Number(existing?.quantity) || 1), propertyId);
      // Seed the occurrence grid (all candidates pre-checked, §3.2) on first enable of a card-option.
      if (catalogOpt && catalogOpt.showsPlanningCard && !(existing && Array.isArray(existing.cardOccurrences) && existing.cardOccurrences.length)) {
        setOptionCardOccurrences(optionId, buildInitialCardGrid(catalogOpt, form.startDate, form.endDate, form.checkInTime, form.checkOutTime), propertyId);
      }
      return;
    }
    setOptionQuantity(optionId, 0, propertyId);
    // specs/linen/bed-config-in-linen-card.md §3 rule 3 — disabling a `countsAsBedLinen = 1`
    // option zeroes the single/double bed counters in form state, mirroring the server invariant
    // on save (rule 7). Baby beds are NOT cleared (§10 follow-up 2026-06-08): they are independent
    // of the bed-linen option and stay editable in the Voyageurs card whenever babies > 0.
    const opt = propertyOptions.find((o) => o.id === optionId);
    if (opt && Number(opt.countsAsBedLinen || 0) === 1 && propertyId === undefined) {
      updateForm({ singleBeds: '', doubleBeds: '' });
    }
  };

  // Option-driven planning cards (specs/options/option-planning-card.md §3.4): when the stay dates change,
  // reconcile every enabled daily card-option's occurrence grid — new in-range days appear
  // pre-checked, out-of-range days drop, existing check/time state is preserved.
  useEffect(() => {
    setForm((prev) => {
      let changed = false;
      const next = (prev.selectedOptions || []).map((so) => {
        if (!Array.isArray(so.cardOccurrences)) return so;
        const cat = (propertyOptions || []).find((o) => Number(o.id) === Number(so.optionId));
        if (!cat || !cat.showsPlanningCard || !isDailyCard(cat)) return so;
        const reconciled = reconcileCardGrid(cat, prev.startDate, prev.endDate, so.cardOccurrences, prev.checkInTime, prev.checkOutTime);
        if (reconciled === so.cardOccurrences) return so;
        changed = true;
        return { ...so, cardOccurrences: reconciled };
      });
      return changed ? { ...prev, selectedOptions: next } : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.startDate, form.endDate, form.checkInTime, form.checkOutTime, propertyOptions]);

  return {
    lineIs, resetGroupDefaults, exceedsGuestCapacity, exceedsSingleBedsLimit, exceedsDoubleBedsLimit,
    exceedsGuestsCapacity, guestsCount, maxGuestsAllowed, exceedsBabiesCapacity, babiesCount, maxBabiesAllowed,
    quantityPersons, quantityNights, maxSingleBeds, maxDoubleBeds, bedsCapacityMismatch, reservationBedCapacity,
    requiredRegularBeds, maxBabyBedsByRule, remainingBabyBeds, babyBedsOffered, handleSuggestBeds,
    firstEnabledBedLinenOptionId, bedLinenOptionEnabled, bedLinenForcedOptionIds, lockedIncludedOptionIds,
    setOptionEnabled, setOptionQuantity, setOptionCardOccurrences, setOptionCardPersons, setOptionTypedCount,
    setOptionStayCount, setOptionFollowsParty, captureOptionsState, restoreOptionsState, setPropertyBeds,
    setPropertySurchargeOffered,
  };
}
