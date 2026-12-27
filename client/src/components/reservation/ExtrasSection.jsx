import React, { useMemo, useState } from 'react';
import {
  Box, Card, CardContent, Typography, Stack, Divider, Button, TextField, Chip,
  FormControlLabel, Switch, Tooltip
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArithmeticTextField from '../ArithmeticTextField';
import QuantityField from '../QuantityField';
import { useReservationForm, ReservationFormProvider } from './ReservationFormContext';
import StatusBadge from '../StatusBadge';
import { formatCurrency } from '../../utils/formatters';
import OptionRow, { ComposedBedCounters } from './OptionRow';
import OptionCategorySection from './OptionCategorySection';
import FoldToggle from '../FoldToggle';
import { COMPLEMENT_TOOLTIP, PRICE_TYPE_LABELS } from './extrasLabels';
import { useSlot } from '../../plugins/sdk/useSlot';
import { Contribution } from '../../plugins/sdk/Slot';
import { ARRIVAL_LINE_CAPTION, OFFERED_LINE_CAPTION, PAID_LABEL_CAPTION } from '../../constants/reservationLock';
import { resourceLineKey, displayedFloor } from '../../utils/arrivalLineKey';

const NO_ARRIVAL_LINES = {};
// The scope of the lines bought for the whole stay (see ReservationPage's `lineIs`).
const STAY_SCOPE = 'stay';

// specs/options/baby-bed-supplement.md §6 — the cot supplement is engine-derived and read-only, so the only
// honest reason to show its row is that the engine actually billed it. Keying on the quote rather
// than on the « Lits bébé » counter keeps the row and the récapitulatif in lockstep in every case
// the SERVER decides alone: no cot, a logement that doesn't charge for cots, and above all a
// booking taken before the supplement existed (§3.3) — announcing a price it will never bill.
const dormantBabyBedTest = (propertyOptions, pricingQuote) => {
  const babyBedOptionId = (propertyOptions || []).find((o) => o.autoOptionType === 'baby_bed')?.id;
  const babyBedBilled = babyBedOptionId != null
    && (pricingQuote?.optionLines || []).some((l) => !l.isCustom && Number(l.optionId) === Number(babyBedOptionId));
  return (o) => o?.autoOptionType === 'baby_bed' && !babyBedBilled;
};
const visibleOptionsOf = (propertyOptions, pricingQuote) => {
  const isDormant = dormantBabyBedTest(propertyOptions, pricingQuote);
  return (propertyOptions || [])
    .filter((o) => Number(o.displayToClient == null ? 1 : o.displayToClient) !== 0)
    .filter((o) => !isDormant(o));
};

// The lists of one catalogue, as the form context scopes them: the flat list, then the server's category sections
// (specs/options/option-categories.md §3 rule 4). Falls back to the flat list when the payload predates the feature.
function optionLists(ctx) {
  const { propertyOptions, propertyOptionGroups, pricingQuote } = ctx;
  const isDormant = dormantBabyBedTest(propertyOptions, pricingQuote);
  const visible = visibleOptionsOf(propertyOptions, pricingQuote);
  return {
    visible,
    ungrouped: (propertyOptionGroups?.ungrouped || visible).filter((o) => !isDormant(o)),
    groups: (propertyOptionGroups?.groups || [])
      .map((group) => ({ ...group, options: (group.options || []).filter((o) => !isDormant(o)) }))
      .filter((group) => group.options.length > 0),
  };
}

// "Enabled" here mirrors OptionRow's own rule: an explicit quantity, a bed-linen option forced on by a property default
// (specs/linen/bed-config-in-linen-card.md §3 rule 4.bis), a service included in the rate
// (specs/tourist-tax/tourist-tax-included-services-deduction.md rule 4) or a mandatory line of a composed property.
const isOptionEnabled = (ctx, opt) => {
  const selected = ctx.form.selectedOptions.find((so) => so.optionId === opt.id);
  return Boolean(selected && Number(selected.quantity) > 0)
    || Boolean(ctx.bedLinenForcedOptionIds?.has(opt.id))
    || Boolean(ctx.lockedIncludedOptionIds?.has(opt.id))
    || Boolean(ctx.mandatoryOptionIds?.has(Number(opt.id)));
};
// What a fold never hides (specs/reservations/reservation-fiche-declutter.md rule 5): an enabled option, one the quote bills, or one a plugin has
// something to say about (an insurance still active although its line was removed).
const isOptionTaken = (ctx, opt) => isOptionEnabled(ctx, opt)
  || (ctx.pricingQuote?.optionLines || []).some((line) => !line.isCustom && Number(line.optionId) === Number(opt.id))
  || (ctx.lineContributions || []).some((c) => ctx.pluginBlocks?.[c.pluginId] && c.appliesTo(opt));

// A resource's state on the stay. A line the stay carries read-only, or one in conflict on the dates, is never folded.
function resourceState(resource, form) {
  const selected = form.selectedResources.find((sr) => sr.resourceId === resource.id);
  const enabled = Boolean(selected && Number(selected.quantity) > 0);
  const isPerHour = resource.priceType === 'per_hour';
  const readOnly = Boolean(resource.readOnly);
  // A read-only line is already on the stay: it is never « Indispo ».
  const unavailable = !readOnly && Number(resource.available || 0) <= 0;
  const requestedTooMuch = selected && Number(selected.quantity || 0) > Number(resource.available || 0);
  const conflict = Boolean(selected) && !isPerHour && (unavailable || requestedTooMuch);
  return { selected, enabled, isPerHour, readOnly, unavailable, conflict, taken: enabled || readOnly || conflict };
}

// How many options and resources the fold of a card hides (`others`), and whether something is shown beside the button.
function foldCounts(ctx, resources = []) {
  const { ungrouped, groups } = optionLists(ctx);
  const all = [...ungrouped, ...groups.flatMap((group) => group.options)];
  const takenOptions = all.filter((opt) => isOptionTaken(ctx, opt)).length;
  const takenResources = resources.filter((resource) => resourceState(resource, ctx.form).taken).length;
  return { others: all.length - takenOptions + resources.length - takenResources, anyTaken: takenOptions + takenResources > 0 };
}

// The wording of the options fold on the bath fiche too: « Voir les N autres », « Voir l’autre », « Voir les N options », « Voir l’option ».
const foldLabel = (count, anyTaken) => (count === 1 ? (anyTaken ? 'Voir l’autre' : 'Voir l’option') : `Voir les ${count} ${anyTaken ? 'autres' : 'options'}`);

function OptionsFoldToggle({ counts, expanded, onToggle }) {
  if (counts.others <= 0) return null;
  return <FoldToggle expanded={expanded} onToggle={onToggle}>{expanded ? 'Réduire' : foldLabel(counts.others, counts.anyTaken)}</FoldToggle>;
}

// The form context plus what live plugins draw under an option line: `isOptionTaken` reads both.
const useExtrasContext = () => {
  const form = useReservationForm();
  const lineContributions = useSlot('reservation.optionLine');
  return useMemo(() => ({ ...form, lineContributions }), [form, lineContributions]);
};

// A stored reservation folds what is not taken; a fiche being created, and a quote, show every option as before (rule 6).
const useFoldable = () => {
  const { reservationId, isDevisMode } = useReservationForm();
  return Boolean(reservationId) && !isDevisMode;
};

/**
 * The « Options » list of one catalogue — the fiche's property, or (inside a property group) that property's own catalogue: the flat list, then the
 * server's category sections. Reads `propertyOptions`, `propertyOptionGroups`, `form` and the quote from the form context it stands in.
 *
 * Props: heading, expanded — `undefined` shows everything with the category folds (creation, quote); `false` only the taken options in one list;
 * `true` every option in the catalogue order, categories without a fold of their own.
 */
function OptionsBlock({ heading = 'Options', expanded }) {
  const ctx = useExtrasContext();
  const { visible, ungrouped, groups } = optionLists(ctx);
  if (visible.length === 0) return null;
  // Rendered outside the collapse: what's selected, plus the options flagged `alwaysVisible`
  // (specs/options/option-categories.md §3 rule 9bis) — that's how « Petit déjeuner » keeps showing on every
  // fiche now that it lives under « Restauration ». Mirrors `isPinnedOption` server-side.
  const isOptionPinned = (opt) => Boolean(opt.alwaysVisible) || isOptionEnabled(ctx, opt);
  const heading3 = heading && <Typography variant="subsectionHeader" sx={{ mb: 1.5 }}>{heading}</Typography>;
  if (expanded === false) {
    const taken = [...ungrouped, ...groups.flatMap((group) => group.options)].filter((opt) => isOptionTaken(ctx, opt));
    if (taken.length === 0) return null;
    return (
      <Box>
        {heading3}
        <Stack spacing={1.25}>{taken.map((opt) => <OptionRow key={opt.id} opt={opt} />)}</Stack>
      </Box>
    );
  }
  return (
    <Box>
      {heading3}
      <Stack spacing={1.25}>
        {ungrouped.map((opt) => <OptionRow key={opt.id} opt={opt} />)}
      </Stack>
      {/* Categories (specs/options/option-categories.md §3 rules 7-11): collapsed sections after the
          flat list. The enabled/remaining split is the only client-side derivation here —
          it reads the operator's CURRENT, unsaved selection, which by definition can't come
          from the server. Membership and order do come from the server (`groups`). */}
      {groups.length > 0 && (
        <Stack spacing={2} sx={{ mt: heading || ungrouped.length ? 2 : 0 }}>
          {groups.map((group) => (
            <OptionCategorySection
              key={group.category}
              category={group.category}
              pinned={group.options.filter((o) => isOptionPinned(o))}
              foldable={group.options.filter((o) => !isOptionPinned(o))}
              enabledCount={group.options.filter((o) => isOptionEnabled(ctx, o)).length}
              flat={expanded ? group.options : null}
            />
          ))}
        </Stack>
      )}
    </Box>
  );
}

// The catalogue of a property card: its articles bought for the party (stay-wide) are the stay's, so they leave it — except those a stored fiche already sold on this
// property, which stay where they were sold at their sold price (composed-stay-shared-options rule 10).
function catalogueWithoutStayWide(catalogue, keepIds) {
  if (!catalogue) return null;
  const keep = (option) => Number(option.stayWide || 0) !== 1 || keepIds.has(Number(option.id));
  const groups = catalogue.optionGroups;
  return {
    options: (catalogue.options || []).filter(keep),
    optionGroups: groups ? {
      ...groups,
      ungrouped: (groups.ungrouped || []).filter(keep),
      groups: (groups.groups || []).map((group) => ({ ...group, options: (group.options || []).filter(keep) })).filter((group) => group.options.length > 0),
    } : null,
  };
}

const peopleText = (n) => `${n} personne${n > 1 ? 's' : ''}`;

/**
 * One property of a composed fiche, in a card of its own (specs/reservations/composed-stay-shared-options.md rule 9): that property's catalogue only (what is not bought for
 * the whole stay), its lines (each tagged with the property), its own « Comprise » defaults, the people placed there, and — in its « Linge de lit » line — its own beds.
 * The rows are the ordinary ones: they read a form context scoped to the card, so every toggle names the property it acts on.
 *
 * Props: group { propertyId, name, persons, defaults, beds, catalogue: { options, optionGroups } | null }, lead (the property that leads the stay)
 */
function PropertyOptionsCard({ group, lead }) {
  const ctx = useExtrasContext();
  const {
    formSectionCardSx, lockedSectionSx, formSectionContentSx, extrasWindowOpen,
  } = ctx;
  const scoped = useMemo(() => {
    const { form, composedLeadId, pricingQuote, propertyMandatoryLines } = ctx;
    const inGroup = (line) => !line.stayWide && !(line.mandatory && line.propertyId == null) && Number(line.propertyId ?? composedLeadId) === group.propertyId;
    const lines = form.selectedOptions.filter(inGroup);
    const carried = new Set(lines.map((so) => Number(so.optionId)));
    const offeredDefaults = group.defaults.filter((d) => d.offered).map((d) => Number(d.optionId));
    const catalogue = catalogueWithoutStayWide(group.catalogue, carried);
    return {
      ...ctx,
      form: { ...form, selectedOptions: lines },
      propertyOptions: catalogue ? catalogue.options : [],
      propertyOptionGroups: catalogue ? catalogue.optionGroups : null,
      pricingQuote: pricingQuote ? { ...pricingQuote, optionLines: (pricingQuote.optionLines || []).filter((line) => line.isCustom || (!line.stayWide && Number(line.propertyId ?? composedLeadId) === group.propertyId)) } : pricingQuote,
      quantityPersons: group.persons,
      lockedIncludedOptionIds: new Set(ctx.reservationId ? offeredDefaults.filter((id) => carried.has(id)) : offeredDefaults),
      mandatoryOptionIds: new Set((propertyMandatoryLines || []).filter((line) => Number(line.propertyId) === group.propertyId).map((line) => Number(line.optionId))),
      // Rules 12, 16 — without a linen option in its catalogue, a property's bed counters sit on its card, under its options.
      composedBeds: group.beds ? {
        ...group.beds,
        hasLinen: Boolean(group.catalogue) && (group.catalogue.options || []).some((option) => Number(option.countsAsBedLinen || 0) === 1),
        onChange: (patch) => ctx.setPropertyBeds(group.propertyId, patch),
      } : undefined,
      bedLinenForcedOptionIds: new Set(),
      firstEnabledBedLinenOptionId: null,
      bedLinenOptionEnabled: false,
      setOptionEnabled: (optionId, enabled) => ctx.setOptionEnabled(optionId, enabled, group.propertyId),
      setOptionQuantity: (optionId, quantity) => ctx.setOptionQuantity(optionId, quantity, group.propertyId),
      setOptionInComplement: (optionId, value) => ctx.setOptionInComplement(optionId, value, group.propertyId),
      setOptionCardOccurrences: (optionId, occurrences) => ctx.setOptionCardOccurrences(optionId, occurrences, group.propertyId),
      setOptionCardPersons: (optionId, persons) => ctx.setOptionCardPersons(optionId, persons, group.propertyId),
      setOptionTypedCount: (optionId, kind, count) => ctx.setOptionTypedCount(optionId, kind, count, group.propertyId),
      setOptionStayCount: (optionId, count) => ctx.setOptionStayCount(optionId, count, group.propertyId),
      setOptionFollowsParty: (optionId) => ctx.setOptionFollowsParty(optionId, group.propertyId),
    };
  }, [ctx, group]);
  const hasRows = Boolean(group.catalogue) && ((scoped.propertyOptions || []).length > 0);
  const foldable = useFoldable();
  const [expanded, setExpanded] = useState(false);
  const counts = foldCounts(scoped);
  // Loop dec3 hourly-gift-9 — on a quote or a fiche being created each property's card shows one line and « Modifier »; only the lead property's opens at once.
  const [cardOpen, setCardOpen] = useState(lead);
  const oneLine = !foldable && !cardOpen && Boolean(group.catalogue) && hasRows;
  const takenTitles = useMemo(() => {
    const { ungrouped, groups } = optionLists(scoped);
    return [...ungrouped, ...groups.flatMap((g) => g.options)].filter((opt) => isOptionTaken(scoped, opt)).map((opt) => opt.title || opt.name).filter(Boolean);
  }, [scoped]);
  return (
    <Card variant="outlined" data-testid="option-property-card" role="group" aria-label={group.name} sx={{ ...formSectionCardSx, ...(extrasWindowOpen ? null : lockedSectionSx) }}>
      <CardContent sx={formSectionContentSx}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <Typography variant="sectionHeader" component="h2" sx={{ overflowWrap: 'anywhere', minWidth: 0 }}>{group.name}</Typography>
          {!foldable && group.catalogue && hasRows && <FoldToggle expanded={cardOpen} onToggle={() => setCardOpen((v) => !v)}>{cardOpen ? 'Replier' : 'Modifier'}</FoldToggle>}
        </Box>
        <Typography variant="body2" color="text.secondary" sx={{ mb: oneLine ? 0 : 2, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
          {peopleText(group.persons)}{lead ? ' · logement principal' : ''}{oneLine && takenTitles.length > 0 ? ` · ${takenTitles.join(', ')}` : ''}
        </Typography>
        {!oneLine && (
        <ReservationFormProvider value={scoped}>
          {!group.catalogue && <Typography variant="body2" color="text.secondary">Chargement des options…</Typography>}
          {group.catalogue && hasRows && <OptionsBlock expanded={foldable ? expanded : undefined} />}
          {group.catalogue && hasRows && foldable && <OptionsFoldToggle counts={counts} expanded={expanded} onToggle={() => setExpanded((v) => !v)} />}
          {group.catalogue && !hasRows && <Typography variant="body2" color="text.secondary">Aucune option propre à ce logement.</Typography>}
          {group.catalogue && scoped.composedBeds && !scoped.composedBeds.hasLinen && <ComposedBedCounters />}
        </ReservationFormProvider>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The articles bought for the whole stay, once (rule 3): the server's catalogue of them (`quote.composedStayOptions`: priced at the highest of the properties that
 * offer them, free units summed), read through a form context scoped to the stay — every toggle names the whole stay, not a property.
 *
 * `useStayWideScope(catalogue)` is that context (null without a catalogue); `StayWideOptions` draws it.
 *
 * Props: catalogue { options, optionGroups, includedOptionIds, persons }
 */
function useStayWideScope(catalogue) {
  const ctx = useExtrasContext();
  return useMemo(() => {
    if (!catalogue) return null;
    const { form, pricingQuote } = ctx;
    const lines = form.selectedOptions.filter((line) => line.stayWide);
    const carried = new Set(lines.map((so) => Number(so.optionId)));
    const included = (catalogue.includedOptionIds || []).map(Number);
    return {
      ...ctx,
      form: { ...form, selectedOptions: lines },
      propertyOptions: catalogue.options,
      propertyOptionGroups: catalogue.optionGroups,
      pricingQuote: pricingQuote ? { ...pricingQuote, optionLines: (pricingQuote.optionLines || []).filter((line) => line.isCustom || line.stayWide) } : pricingQuote,
      lockedIncludedOptionIds: new Set(ctx.reservationId ? included.filter((id) => carried.has(id)) : included),
      mandatoryOptionIds: undefined,
      composedBeds: undefined,
      bedLinenForcedOptionIds: new Set(),
      firstEnabledBedLinenOptionId: null,
      bedLinenOptionEnabled: false,
      setOptionEnabled: (optionId, enabled) => ctx.setOptionEnabled(optionId, enabled, STAY_SCOPE),
      setOptionQuantity: (optionId, quantity) => ctx.setOptionQuantity(optionId, quantity, STAY_SCOPE),
      setOptionInComplement: (optionId, value) => ctx.setOptionInComplement(optionId, value, STAY_SCOPE),
      setOptionCardOccurrences: (optionId, occurrences) => ctx.setOptionCardOccurrences(optionId, occurrences, STAY_SCOPE),
      setOptionCardPersons: (optionId, persons) => ctx.setOptionCardPersons(optionId, persons, STAY_SCOPE),
      setOptionTypedCount: (optionId, kind, count) => ctx.setOptionTypedCount(optionId, kind, count, STAY_SCOPE),
      setOptionStayCount: (optionId, count) => ctx.setOptionStayCount(optionId, count, STAY_SCOPE),
      setOptionFollowsParty: (optionId) => ctx.setOptionFollowsParty(optionId, STAY_SCOPE),
    };
  }, [ctx, catalogue]);
}

function StayWideOptions({ scoped, expanded }) {
  return (
    <ReservationFormProvider value={scoped}>
      <OptionsBlock heading={null} expanded={expanded} />
    </ReservationFormProvider>
  );
}

/**
 * A stay-level article every composed stay of this kind carries — the « Forfait privatisation » (rule 13): its switch is locked ON with the badge
 * « Obligatoire »; no « Offrir », no price field, no quantity. What it costs is the server's line.
 *
 * Props: line { optionId, title, totalPrice }
 */
function MandatoryOptionRow({ line }) {
  return (
    <Card variant="outlined" data-testid="mandatory-option" sx={{ bgcolor: 'background.paper', borderColor: 'success.main' }}>
      <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
        <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
              <Typography sx={{ fontWeight: 600 }}>{line.title}</Typography>
              <StatusBadge status="info" label="Obligatoire" />
            </Stack>
            <Typography variant="body2" color="text.secondary">{formatCurrency(line.totalPrice)}</Typography>
          </Box>
          <Switch checked disabled slotProps={{ input: { 'aria-label': line.title } }} />
        </Stack>
      </CardContent>
    </Card>
  );
}

/**
 * Options et ressources card: catalog options (incl. auto-timed), custom options, and resource pickers.
 * Reads everything from the reservation form context — no props.
 */
export default function ExtrasSection() {
  const ctx = useExtrasContext();
  const {
    formSectionCardSx, lockedSectionSx, formSectionContentSx,
    form, propertyOptions, displayableResources, pricingQuote, pricingQuotePending, storedSummary,
    quantityPersons, quantityNights, toDisplayedQuantity, toBaseQuantity,
    setResourceEnabled, setResourceQuantity, setResourceSessions,
    addCustomOption, updateCustomOption, removeCustomOption, isReservationLocked,
    // specs/sas/mid-stay-extras-on-locked-fiche.md — the server-decided window and the floor of each line
    // sold at arrival; absent (older context) → the card behaves as before.
    extrasWindowOpen, arrivalLines: rawArrivalLines, frozenCustomOptionIds, paidCustomOptionIds,
    setResourceInComplement,
    isDevisMode, isPlatformSale, selectedProp,
    optionPropertyGroups, mandatoryOptionLines, composedStayCatalogue,
  } = ctx;
  // One fold for everything this card does not take (rules 1-5), local and closed at each opening.
  const foldable = useFoldable();
  const [expanded, setExpanded] = useState(false);
  const stayScope = useStayWideScope(composedStayCatalogue);
  // multi-property-stays rule 15 — a composed fiche sells its options property by property, then the stay's own articles in a « Séjour » group.
  const composed = Array.isArray(optionPropertyGroups);
  const hasOptions = composed || visibleOptionsOf(propertyOptions, pricingQuote).length > 0;
  // The server lists only what is offered; a resource the stay carries but the catalogue hides comes
  // back from `frozenResources`, read-only (specs/plugins/plugins-phase-3c-hourly-resources.md rule 18).
  const offerableResources = displayableResources;
  // What plugins draw under a resource line (rule 21): the sessions of a resource sold by the hour.
  const resourceLineSlots = useSlot('reservation.resourceLine');
  const arrivalLines = rawArrivalLines || NO_ARRIVAL_LINES;
  // Inside the window the card is live again (rule 15); outside it the whole card stays locked.
  const extrasLocked = Boolean(isReservationLocked) && !extrasWindowOpen;
  // Rule 8 — a mid-stay sale goes to the end-of-stay complement whatever its routing: the switch would
  // do nothing, so it is frozen while the window is open.
  const routingLocked = extrasLocked || Boolean(extrasWindowOpen);
  // specs/sas/force-extras-complement-on-platform.md §3: non-direct platforms DEFAULT every operator-added
  // extra into Complément, but the per-line "Compl." toggle stays available so a line can be pulled
  // back out (rule 1bis). A muted caption explains the default. Only engine-derived auto-options keep
  // their toggle hidden — their routing is the algorithm's, not the operator's (rule 5).
  const isPlatformReservation = Boolean(isPlatformSale);
  // A freshly-added line carries no explicit `inComplement` flag yet; on a platform reservation it
  // defaults INTO Complément, so the toggle must read ON until the operator flips it. A DEVIS is the
  // exception: a quote shows the guest one total, so every extra starts inside the acompte/solde
  // split whatever the platform (specs/devis/devis-extras-parity-and-price-lock.md §3 rule 17).
  const complementChecked = (value) => (value == null ? (isPlatformReservation && !isDevisMode) : Boolean(value));
  // Internal-only options (specs/linen/laundry-bath-mat.md §3 rule 11, e.g. the bath-mat option) are
  // never shown as selectable extras on the fiche — they're managed globally and counted in the
  // laundry/stock only. `displayToClient` absent → visible (back-compat).
  // composed-stay-shared-options rules 9, 11 — a composed fiche reads one card per property, then the card of the stay, at the level of « Client » and « Finance ».
  const stayPersons = composedStayCatalogue ? composedStayCatalogue.persons : 0;
  const folded = foldable && !expanded;
  const hasStayWideRows = Boolean(stayScope) && composedStayCatalogue.options.length > 0;
  const shownResources = folded ? offerableResources.filter((resource) => resourceState(resource, form).taken) : offerableResources;
  const customLines = form.customOptions || [];
  const counts = foldCounts(composed ? (stayScope || { ...ctx, propertyOptions: [], propertyOptionGroups: null }) : ctx, offerableResources);
  const addLineButton = (
    <Button size="small" variant="outlined" onClick={addCustomOption} disabled={extrasLocked}>
      Ajouter une ligne
    </Button>
  );
  const foldToggle = foldable ? <OptionsFoldToggle counts={counts} expanded={expanded} onToggle={() => setExpanded((v) => !v)} /> : null;
  return (
    <>
    {composed && optionPropertyGroups.map((group, index) => <PropertyOptionsCard key={group.propertyId} group={group} lead={index === 0} />)}
    <Card variant="outlined" data-testid={composed ? 'option-stay-card' : undefined} sx={{ ...formSectionCardSx, ...(extrasWindowOpen ? null : lockedSectionSx) }}>
      <CardContent sx={formSectionContentSx}>
        <Typography variant="sectionHeader" component="h2" sx={{ mb: composed ? 0 : 2 }}>{composed ? 'Options du séjour' : 'Options et ressources'}</Typography>
        {composed && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2, fontVariantNumeric: 'tabular-nums' }}>
            {peopleText(stayPersons)} · {optionPropertyGroups.length} logement{optionPropertyGroups.length > 1 ? 's' : ''}
          </Typography>
        )}
        {isPlatformReservation && !isDevisMode && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5, fontStyle: 'italic' }}>
            Réservation plateforme — les extras sont placés en paiement complémentaire par défaut (modifiable par ligne).
          </Typography>
        )}
        <Stack spacing={2}>
          {composed ? (
            <>
              {(mandatoryOptionLines || []).length > 0 && (
                <Stack spacing={1.25} data-testid="option-stay-group">
                  {mandatoryOptionLines.map((line) => <MandatoryOptionRow key={`${line.optionId}`} line={line} />)}
                </Stack>
              )}
              {hasStayWideRows && <StayWideOptions scoped={stayScope} expanded={foldable ? expanded : undefined} />}
              {optionPropertyGroups.length === 0 && (
                <Typography variant="body2" color="text.secondary">Les logements du séjour donnent leurs options.</Typography>
              )}
            </>
          ) : <OptionsBlock expanded={foldable ? expanded : undefined} />}

          <>
            {hasOptions && !composed && <Divider />}
            <Box>
              {!foldable && (
                <Stack direction="row" sx={{ mb: 1.5, alignItems: 'center', justifyContent: 'space-between' }}>
                  <Typography variant="subsectionHeader">Options personnalisées</Typography>
                  {addLineButton}
                </Stack>
              )}
              {foldable && customLines.length > 0 && <Typography variant="subsectionHeader" sx={{ mb: 1.5 }}>Options personnalisées</Typography>}
              {customLines.length === 0 ? (
                !foldable && (
                  <Typography variant="body2" color="text.secondary">
                    Aucune option personnalisée.
                  </Typography>
                )
              ) : (
                <Stack spacing={1.25}>
                  {customLines.map((line) => {
                    const soldAtArrival = line.customOptionId != null && (frozenCustomOptionIds || []).includes(Number(line.customOptionId));
                    const lineLocked = extrasLocked || soldAtArrival;
                    // Rule 123 — a free line already paid is named by its label: the server refuses its renaming, the field says so first.
                    const labelPaid = !soldAtArrival && line.customOptionId != null && (paidCustomOptionIds || []).includes(Number(line.customOptionId));
                    return (
                    <Card key={line.customKey} variant="outlined" sx={{ bgcolor: 'background.paper' }}>
                      <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                        <Stack spacing={1.25}>
                          <TextField
                            size="small"
                            label="Description"
                            value={line.description || ''}
                            onChange={(e) => updateCustomOption(line.customKey, { description: e.target.value })}
                            disabled={lineLocked || labelPaid}
                            fullWidth
                          />
                          {labelPaid && !extrasLocked && (
                            <Typography variant="caption" color="text.secondary" sx={{ mt: '4px !important' }}>
                              {PAID_LABEL_CAPTION}
                            </Typography>
                          )}
                          {soldAtArrival && (
                            <Typography variant="caption" color="text.secondary" sx={{ mt: '4px !important' }}>
                              {line.offered ? OFFERED_LINE_CAPTION : ARRIVAL_LINE_CAPTION}
                            </Typography>
                          )}
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { xs: 'stretch', sm: 'center' } }}>
                            {/* ArithmeticTextField (specs/reservations/reservation-price-arithmetic.md): text input
                                that accepts the French comma (« 12,5 ») and commits on Enter/blur. A
                                type="number" here turned « 12, » into an empty value → amount 0 → the
                                live recompute dropped the line entirely (bug 2026-07-20). */}
                            <ArithmeticTextField
                              size="small"
                              label={(pricingQuote?.vatRegime ?? storedSummary?.vatRegime)?.regime === 'not_subject' ? 'Prix' : 'Prix TTC'}
                              value={line.amount ?? 0}
                              onCommit={(v) => updateCustomOption(line.customKey, { amount: v === '' ? 0 : v })}
                              disabled={lineLocked}
                              sx={{ width: { xs: '100%', sm: 180 } }}
                            />
                            {/* Force-to-complement override (spec force-item-to-complement.md §6.4).
                                Small Switch + Tooltip pattern — see comment on the regular-option block
                                above. On platform reservations it defaults ON but stays editable
                                (specs/sas/force-extras-complement-on-platform.md §3 rule 1bis). */}
                            <Tooltip title={COMPLEMENT_TOOLTIP} arrow>
                              <FormControlLabel
                                sx={{ m: 0 }}
                                control={
                                  <Switch
                                    size="small"
                                    slotProps={{ input: { 'aria-label': 'Forcer en complément' } }}
                                    checked={complementChecked(line.inComplement)}
                                    onChange={(e) => updateCustomOption(line.customKey, { inComplement: e.target.checked })}
                                    disabled={routingLocked}
                                  />
                                }
                                label={<Typography variant="caption" sx={{ color: 'text.secondary' }}>Compl.</Typography>}
                              />
                            </Tooltip>
                            <Button color="error" variant="text" onClick={() => removeCustomOption(line.customKey)} disabled={lineLocked}>
                              Supprimer
                            </Button>
                          </Stack>
                        </Stack>
                      </CardContent>
                    </Card>
                    );
                  })}
                </Stack>
              )}
              {foldable && (
                <Stack direction="row" sx={{ mt: customLines.length > 0 ? 1.25 : 0, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  {foldToggle || <span />}
                  {addLineButton}
                </Stack>
              )}
            </Box>
          </>

          {shownResources.length > 0 && (
            <>
              {hasOptions && !composed && <Divider />}
              <Box>
                <Typography variant="subsectionHeader" gutterBottom>Ressources</Typography>
                <Stack spacing={1.25}>
                  {shownResources.map(resource => {
                    // specs/plugins/plugins-phase-3c-hourly-resources.md rule 4 — hours for `per_hour` only.
                    const {
                      selected, enabled, isPerHour, readOnly, unavailable, conflict: resourceConflict,
                    } = resourceState(resource, form);
                    const isHourlyScheduled = Boolean(resource.showsPlanningCard) && isPerHour;
                    const hasFreeFirstHour = isPerHour && Number(resource.freeMinutes || 0) >= 60;
                    const arrivalLine = arrivalLines[resourceLineKey(resource.id)];
                    // The server's figure for this line (billed units of one quantity); 1 until the quote has priced it.
                    const servedLine = pricingQuote?.resourceLines?.find((l) => Number(l.resourceId) === Number(resource.id));
                    const unitMultiplier = Number(servedLine?.unitMultiplier) || 1;
                    // A figure typed against a multiplier the server has not re-served (persons/dates just changed, resource just enabled) would store a wrong base quantity.
                    const multiplierStale = Boolean(selected) && ['per_person', 'per_night', 'per_person_per_night'].includes(resource.priceType) && (Boolean(pricingQuotePending) || !servedLine);
                    let factorHint = '';
                    if (resource.priceType === 'per_person') factorHint = `×${quantityPersons} pers.`;
                    else if (resource.priceType === 'per_night') factorHint = `×${quantityNights} j.`;
                    else if (resource.priceType === 'per_person_per_night') factorHint = `×${quantityPersons} pers. ×${quantityNights} j.`;
                    return (
                      <Card
                        key={resource.id}
                        variant="outlined"
                        sx={(t) => ({
                          borderColor: resourceConflict
                            ? 'error.main'
                            : unavailable
                              ? 'grey.400'
                              : enabled
                                ? 'info.main'
                                : 'divider',
                          bgcolor: 'background.paper',
                          opacity: unavailable ? 0.72 : 1,
                          boxShadow: enabled && !resourceConflict ? `0 0 0 1px ${alpha(t.palette.info.main, 0.12)}` : 'none',
                          transition: 'background-color 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease, opacity 0.2s ease',
                        })}
                      >
                        <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { xs: 'flex-start', sm: 'flex-start' }, justifyContent: 'space-between' }}>
                            <Box flex={1}>
                              <Typography sx={{ fontWeight: 600 }}>{resource.name}</Typography>
                              <Typography variant="body2" color={resourceConflict ? 'error.main' : 'text.secondary'}>
                                {unavailable
                                  ? 'Déjà réservée'
                                  : `${formatCurrency(resource.price)} ${PRICE_TYPE_LABELS[resource.priceType] || ''}${factorHint ? ` • ${factorHint}` : ''}${!isPerHour ? ` • ${resource.available} dispo` : ''}`}
                              </Typography>
                              {arrivalLine && (
                                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                                  {arrivalLine.reason === 'offered' ? OFFERED_LINE_CAPTION : ARRIVAL_LINE_CAPTION}
                                </Typography>
                              )}
                              {hasFreeFirstHour && (
                                <Typography variant="caption" sx={{ color: 'success.main', fontWeight: 600 }}>
                                  1ère heure offerte pour ce logement
                                </Typography>
                              )}
                            </Box>
                            <Stack spacing={0.5} sx={{ alignItems: 'flex-end' }}>
                              <FormControlLabel
                                sx={{ m: 0 }}
                                control={<Switch checked={enabled} onChange={(e) => setResourceEnabled(resource.id, e.target.checked)} disabled={unavailable || readOnly || Boolean(arrivalLine)} />}
                                label={unavailable ? 'Indispo' : ''}
                              />
                            </Stack>
                          </Stack>

                          {/* Same layout as the option card (uniform): the [Qté | spacer] + [Compl + Total]
                              row first, then — for an hourly resource — the session editor below (mirrors
                              the option's occurrence checklist placement). */}
                          {readOnly && (
                            <Box sx={{ mt: 1 }}>
                              <Typography variant="body2" sx={{ fontWeight: 600 }}>Prix figé : {formatCurrency(selected?.totalPrice || 0)}</Typography>
                              <Typography variant="caption" color="text.secondary">{resource.readOnlyReason}</Typography>
                            </Box>
                          )}
                          {enabled && !readOnly && (
                            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1, alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between' }}>
                              {/* An hourly-scheduled resource keeps its « Heures » field: the hours are
                                  what is SOLD here, and they get placed on real slots with the guest
                                  during the arrival SAS. The field used to be hidden behind a spacer,
                                  which left the Switch as the only control and the line worth nothing
                                  until a session was typed in
                                  (specs/resources/hourly-resource-quantity-and-sas-scheduling.md §3.1 rule 4). */}
                              <QuantityField
                                size="small"
                                label={isPerHour ? 'Heures' : 'Qté'}
                                min={arrivalLine ? displayedFloor(toDisplayedQuantity(arrivalLine.minQuantity, unitMultiplier), isPerHour) : 1}
                                max={isPerHour ? undefined : (resource.available || 0) * unitMultiplier}
                                value={selected ? toDisplayedQuantity(selected.quantity, unitMultiplier) : unitMultiplier}
                                onCommit={(v) => setResourceQuantity(resource.id, toBaseQuantity(v, unitMultiplier))}
                                error={resourceConflict}
                                helperText={
                                  resourceConflict ? 'Ressource non dispo sur ces dates'
                                    : isHourlyScheduled ? 'Heures vendues — planifiées au check-in.'
                                      : isPerHour ? 'La quantité correspond au nombre d\'heures.' : ''
                                }
                                disabled={extrasLocked || multiplierStale}
                                sx={{ width: { xs: '100%', sm: 200 } }}
                              />
                              <Stack direction="row" spacing={1} sx={{ width: { xs: '100%', sm: 'auto' }, alignItems: 'center', justifyContent: 'flex-end' }}>
                                {/* Force-to-complement override (spec force-item-to-complement.md §6.4).
                                    Small Switch + Tooltip pattern, mirrors the option block above. On
                                    platform reservations it defaults ON but stays editable
                                    (specs/sas/force-extras-complement-on-platform.md §3 rule 1bis). */}
                                <Tooltip title={COMPLEMENT_TOOLTIP} arrow>
                                  <FormControlLabel
                                    sx={{ m: 0 }}
                                    control={
                                      <Switch
                                        size="small"
                                        slotProps={{ input: { 'aria-label': 'Forcer en complément' } }}
                                        checked={complementChecked(selected?.inComplement)}
                                        onChange={(e) => setResourceInComplement(resource.id, e.target.checked)}
                                        disabled={routingLocked}
                                      />
                                    }
                                    label={<Typography variant="caption" sx={{ color: 'text.secondary' }}>Compl.</Typography>}
                                  />
                                </Tooltip>
                                <Chip
                                  size="small"
                                  color="primary"
                                  variant="outlined"
                                  label={`Total: ${formatCurrency(selected?.totalPrice || 0)}`}
                                />
                              </Stack>
                            </Stack>
                          )}

                          {enabled && !readOnly && resourceLineSlots.filter((c) => c.appliesTo(resource, { isDevis: Boolean(isDevisMode) })).map(({ key, pluginId, Component }) => (
                            <Contribution key={`${pluginId}:${key}`} pluginId={pluginId}>
                              <Component
                                resource={resource}
                                sessions={selected?.sessions}
                                sessionPlacements={selected?.sessionPlacements}
                                storedSessions={selected?.storedSessions}
                                stay={{ startDate: form.startDate, endDate: form.endDate, checkInTime: form.checkInTime, checkOutTime: form.checkOutTime, propertyId: selectedProp || undefined }}
                                onSessionsChange={(next) => setResourceSessions(resource.id, next)}
                                disabled={extrasLocked}
                              />
                            </Contribution>
                          ))}
                        </CardContent>
                      </Card>
                    );
                  })}
                </Stack>
              </Box>
            </>
          )}
        </Stack>
      </CardContent>
    </Card>
    </>
  );
}
