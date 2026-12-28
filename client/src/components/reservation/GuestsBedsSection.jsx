import React, { useEffect, useState } from 'react';
import { Alert, Box, Typography, Stack, TextField } from '@mui/material';
import QuantityField from '../QuantityField';
import FicheSectionCard from '../fiche/FicheSectionCard';
import { formatCurrency } from '../../utils/formatters';
import { useReservationForm } from './ReservationFormContext';
import FoldToggle from '../FoldToggle';
import FactList from './FactList';

// specs/tech/reservations-backend-mvc.md rule 15 — a hint as it is typed; only the server refuses.
const PARTY_HINT = 'Un nombre entier, 0 ou plus.';
const partyHint = (value) => (Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? null : PARTY_HINT);

/**
 * Voyageurs card: guest counts + capacity warning.
 *
 * specs/linen/bed-config-in-linen-card.md §3 rule 1 (2026-06-05) — the lits doubles / simples counters,
 * "Suggérer les lits" button, and the `bedsCapacityMismatch` warning live in the "Linge de lit"
 * option card inside `ExtrasSection` (shown only when the bed-linen option is enabled).
 *
 * §10 follow-up (2026-06-08) — the "Lits bébé" counter is the EXCEPTION: a baby bed is an
 * independent resource needed whenever there is a baby or a child, so it is shown HERE (always, when
 * babies + children > 0) instead of being hidden behind the bed-linen option. Title kept "Voyageurs".
 * specs/options/baby-bed-count-independent.md — its count is bounded by the cots free for the stay only,
 * not by the number of babies and children.
 *
 * specs/reservations/property-capacity-single-total.md (2026-08-14) — capacity is ONE total: adultes + enfants +
 * ados ≤ maxGuests, babies bounded separately. The three "over capacity" counters therefore share a
 * single error state, and the property's capacity is shown as a caption next to the title instead of
 * a "(max N)" suffix on the Adultes label.
 *
 * specs/reservations/reservation-fiche-declutter.md rules 19, 24 — a stored reservation opens in reading mode (the party, the baby beds when set,
 * « Modifier » to open the fields). A capacity overrun, a refused number or a value to check opens the card and keeps it open while it stands;
 * a locked, cancelled or read-only fiche has no « Modifier ».
 *
 * Reads everything from the reservation form context — no props.
 */
export default function GuestsBedsSection() {
  const {
    lockedSectionSx,
    form, updateForm, pricingQuote,
    maxGuestsAllowed, maxBabiesAllowed,
    exceedsGuestsCapacity, exceedsBabiesCapacity,
    guestsCount,
    maxBabyBedsByRule, remainingBabyBeds, babyBedsOffered = true,
    isReservationLocked, formReadOnly, reservationId, isDevisMode,
    propertyOptions,
  } = useReservationForm();
  const [open, setOpen] = useState(false);

  const showBabyBed = babyBedsOffered && Number(form.babies || 0) + Number(form.children || 0) > 0;
  // specs/options/baby-bed-supplement.md §6 — a cot is billed per unit for the whole stay, and this counter
  // is the only place the operator decides it. Saying the price here is what stops the line from
  // appearing « out of nowhere » in the récapitulatif. The amount comes from the catalogue option the
  // engine bills (0 / absent = this logement does not charge for cots → nothing to announce).
  const babyBedUnitPrice = Number(
    (propertyOptions || []).find((o) => o.autoOptionType === 'baby_bed' && Number(o.autoEnabled || 0) === 1)?.price || 0,
  );
  const babyBedHelper = `Dispo restante: ${remainingBabyBeds === null ? '...' : remainingBabyBeds}`
    + (babyBedUnitPrice > 0 ? ` · ${formatCurrency(babyBedUnitPrice)} / lit` : '');
  const capacityHint = maxGuestsAllowed
    ? `Jusqu'à ${maxGuestsAllowed} voyageur${maxGuestsAllowed > 1 ? 's' : ''}${maxBabiesAllowed ? ` · ${maxBabiesAllowed} bébé${maxBabiesAllowed > 1 ? 's' : ''}` : ''}`
    : null;

  const typedAlertTitles = [...new Set((pricingQuote?.typedCountAlerts || []).map((alert) => alert.title))];

  const stored = Boolean(reservationId) && !isDevisMode;
  const hasMessage = Boolean(
    exceedsGuestsCapacity || exceedsBabiesCapacity || typedAlertTitles.length > 0
    || ['adults', 'children', 'teens', 'babies'].some((key) => partyHint(form[key])),
  );
  // A message that opened the card leaves it open once answered: the fields never fold under the operator's typing.
  useEffect(() => { if (hasMessage) setOpen(true); }, [hasMessage]);
  const toggle = stored && !isReservationLocked && !formReadOnly && !hasMessage
    ? <FoldToggle expanded={open} onToggle={() => setOpen((v) => !v)}>{open ? 'Replier' : 'Modifier'}</FoldToggle>
    : null;
  const reading = stored && !open && !hasMessage;
  const count = (key, one, many) => (Number(form[key] || 0) > 0 ? `${Number(form[key])} ${Number(form[key]) > 1 ? many : one}` : '');
  const party = [count('adults', 'adulte', 'adultes'), count('children', 'enfant', 'enfants'), count('teens', 'ado', 'ados'), count('babies', 'bébé', 'bébés')].filter(Boolean).join(' · ');
  // A muted caption under the party, never beside the title: a large « Capacité : 6 » there read as this stay's party.
  const hint = capacityHint
    ? <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>{capacityHint}</Typography>
    : null;

  return (
    <FicheSectionCard
      title="Voyageurs"
      aside={toggle}
      asidePlacement="end"
      cardSx={lockedSectionSx}
    >
      {reading ? (
        <FactList facts={[
          { label: 'Composition', value: party },
          { label: 'Lits bébé', value: Number(form.babyBeds || 0) > 0 ? String(Number(form.babyBeds)) : '' },
        ]} />
      ) : (<>
        <Stack spacing={2}>
          {/* The age range is helper text, not part of the label: « Enfants (2 à 12 ans) » was cut to
              « Enfants (2 à 12 a… » in a quarter-width column (2026-10-27 audit). */}
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: 'repeat(4, minmax(0, 1fr))' }, gap: 2 }}>
            <Box>
              <TextField
                label="Adultes"
                helperText={partyHint(form.adults) || '18 ans et plus'}
                type="number"
                value={form.adults}
                onChange={(e) => updateForm({ adults: Number(e.target.value) })}
                fullWidth
                error={exceedsGuestsCapacity || Boolean(partyHint(form.adults))}
                slotProps={{
                  htmlInput: { min: 1 }
                }}
              />
            </Box>
            <Box>
              <TextField
                label="Enfants"
                helperText={partyHint(form.children) || '2 à 12 ans'}
                type="number"
                value={form.children}
                onChange={(e) => updateForm({ children: Number(e.target.value) })}
                fullWidth
                error={exceedsGuestsCapacity || Boolean(partyHint(form.children))}
                slotProps={{
                  htmlInput: { min: 0 }
                }}
              />
            </Box>
            <Box>
              <TextField
                label="Ados"
                helperText={partyHint(form.teens) || '12 à 18 ans'}
                type="number"
                value={form.teens}
                onChange={(e) => updateForm({ teens: Number(e.target.value) })}
                fullWidth
                error={exceedsGuestsCapacity || Boolean(partyHint(form.teens))}
                slotProps={{
                  htmlInput: { min: 0 }
                }}
              />
            </Box>
            <Box>
              <TextField
                label="Bébés"
                helperText={partyHint(form.babies) || '0 à 2 ans'}
                type="number"
                value={form.babies}
                onChange={(e) => updateForm({ babies: Number(e.target.value) })}
                fullWidth
                error={exceedsBabiesCapacity || Boolean(partyHint(form.babies))}
                slotProps={{
                  htmlInput: { min: 0, max: maxBabiesAllowed ?? undefined }
                }}
              />
            </Box>
          </Box>

          {showBabyBed && (
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2 }}>
              <QuantityField
                label="Lits bébé"
                min={0}
                max={maxBabyBedsByRule}
                allowEmpty
                value={form.babyBeds}
                onCommit={(v) => updateForm({ babyBeds: v })}
                fullWidth
                helperText={babyBedHelper}
                disabled={isReservationLocked}
              />
            </Box>
          )}

          {(exceedsGuestsCapacity || exceedsBabiesCapacity) && (
            <Typography variant="body2" color="error">
              Capacité dépassée :
              {exceedsGuestsCapacity ? ` ${guestsCount}/${maxGuestsAllowed} voyageurs.` : ''}
              {exceedsBabiesCapacity ? ` ${Number(form.babies || 0)}/${maxBabiesAllowed} bébés.` : ''}
            </Typography>
          )}
        </Stack>
        {/* specs/options/non-card-option-served-persons.md rule 21 — said at once, where the change was made. */}
        {typedAlertTitles.length > 0 && (
          <Alert severity="warning" sx={{ mt: 2 }}>
            Valeur saisie à vérifier : {typedAlertTitles.join(', ')}
          </Alert>
        )}
      </>)}
      {hint}
    </FicheSectionCard>
  );
}
