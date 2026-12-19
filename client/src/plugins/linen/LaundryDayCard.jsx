/**
 * LaundryDayCard — pure renderer for a laundry card of PlanningPage
 * (specs/linen/weekly-bed-linen-tracking.md §6.1, specs/linen/linen-laundry-days.md §6.2).
 *
 * Sits under the day header of every laundry-day cell. Two blocks side by side: "À apporter"
 * (the linen used since the previous trip) + "À récupérer" (the batches that are ready, with the days
 * they were dropped). Stacks vertically on `xs`. A line « Encore à la blanchisserie » says what is
 * still there and when it will be ready.
 *
 * The server decides which days carry a card (`GET /api/planning/laundry/days`): this component draws
 * what it is given and never hides itself for being empty.
 *
 * Props:
 *   data — the server's card: { kind, dropOff: { singleBeds, doubleBeds, babyBeds, … }, pickUp: same +
 *     `fromTrips: ['YYYY-MM-DD']`, stillAtLaundry: [{ counts, readyOn }] (one per ready date), extraTrip, leftAtLaundry }.
 *     Pass `undefined` / `null` → renders nothing. `dropOff.incomplete` (optional) lists the stays
 *     that declare bed linen with no quantity saved yet — rendered as a warning + clickable chips
 *     (specs/linen/laundry-counts-explicit-option-only.md §3.2).
 *   inventoryAfter — per-type `clean` snapshot at end-of-day on this laundry day. Optional.
 *   date — ISO `YYYY-MM-DD` of this laundry day. Required when `onToggleSkip` is provided
 *     (the handler is called with this date).
 *   isSkipped — boolean. When true: the card greys out (opacity 0.45), the 3 detail blocks
 *     are replaced by a single muted caption "Voyage non réalisé — reporté au prochain
 *     voyage", and the header IconButton swaps to "Réactiver".
 *     Spec: specs/linen/skip-laundry-trip.md §3.3 + §6.
 *   onToggleSkip — `(date, nextValue) => Promise<void>`. When provided, the header shows an
 *     IconButton to flip the skip flag. Omit (or pass null) on read-only surfaces.
 *   onOpenReservation — `(reservationId) => void`. Called when an incompleteness chip is clicked.
 *     Omit → the chips render as plain, non-clickable labels. Kept as a callback (rather than a
 *     `useNavigate` inside) so the card stays a pure renderer, mountable without a Router.
 *   editing / onToggleEdit / onChangeCount / saveStatus — the quantities of « À apporter », edited in place
 *     (specs/linen/laundry-inline-quantities.md): `onToggleEdit` shows the pencil / check, `editing` draws every
 *     type as `− n +`, `onChangeCount(type, number | null)` reports a typed figure (`null` = back to the
 *     computed quantity), `saveStatus` is the short word under the lines (« Enregistrement… »). The card lists
 *     `data.editableTypes` and says « prévu » from `data.dropOffComputed`. Omit `onToggleEdit` on read-only surfaces.
 *   onEditExtra / onDeleteExtra — `(date) => void`. Only read when `data.kind === 'extra'`
 *     (specs/linen/laundry-extra-trip.md §3.5 rule 19): the extra-trip card shows a pencil + a trash
 *     IconButton instead of the skip toggle. Omit both on read-only surfaces (reception role).
 *
 * `data.kind === 'extra'` flags an extra laundry trip on a free date: the title changes, a small
 * « exceptionnel » chip joins it, `data.extraTrip.pickUpAll === false` adds the « Récupération
 * partielle » caption listing `data.leftAtLaundry`, `isSkipped` / `onToggleSkip` are ignored.
 */
import React from 'react';
import { Box, Typography, Stack, IconButton, Tooltip, Chip } from '@mui/material';
import LocalLaundryServiceIcon from '@mui/icons-material/LocalLaundryService';
import EventBusyIcon from '@mui/icons-material/EventBusy';
import EventAvailableIcon from '@mui/icons-material/EventAvailable';
import EditIcon from '@mui/icons-material/Edit';
import CheckIcon from '@mui/icons-material/Check';
import EditCalendarIcon from '@mui/icons-material/EditCalendar';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlineOutlined';
import { formatSheets, formatTowels, formatLinenBlock, formatDropDay } from './formatLinen';
import DropOffLines from './DropOffLines';
import { PlanningLine } from '../sdk';

const DEFAULT_TYPES = ['singleBeds', 'doubleBeds', 'babyBeds', 'largeTowels', 'mediumTowels', 'smallTowels', 'bathMats', 'bathrobes'];

const dayList = (dates) => new Intl.ListFormat('fr', { style: 'long', type: 'conjunction' }).format(dates.map(formatDropDay));

// « déposé mar. 14 et jeu. 16 » — where the pick-up comes from; nothing when nothing is collected.
function provenanceOf(pickUp) {
  const dates = Array.isArray(pickUp?.fromTrips) ? pickUp.fromTrips : [];
  return dates.length > 0 ? `déposé ${dayList(dates)}` : null;
}

// One half of a signed manual line, as positive counts: `sign = 1` keeps the additions, `sign = -1`
// keeps the withdrawals (specs/linen/laundry-manual-removals.md §3 rule 7). Everything else lands at 0, so
// the existing formatters — which only print what is > 0 — render exactly one sentence per half.
function signedHalf(counts, sign) {
  if (!counts) return null;
  const out = {};
  for (const [key, value] of Object.entries(counts)) {
    const n = Number(value) || 0;
    out[key] = Math.sign(n) === sign ? Math.abs(n) : 0;
  }
  return out;
}

function SideBlock({ title, note, side }) {
  const sheetsLine = formatSheets(side);
  const towelsLine = formatTowels(side);
  // Both null → render the em-dash placeholder so the visual symmetry holds when only the
  // other side has something to show.
  const hasAny = sheetsLine || towelsLine;
  return (
    <Box sx={{ flex: 1, minWidth: 0 }}>
      <Typography variant="body2" sx={{ color: 'text.secondary', fontWeight: 600 }}>
        {title}
        {note && (
          <Box component="span" sx={{ fontWeight: 500 }}>{` · ${note}`}</Box>
        )}
      </Typography>
      {!hasAny && (
        <Typography variant="body2" sx={{ fontWeight: 600, color: 'text.primary', mt: 0.25 }}>—</Typography>
      )}
      {sheetsLine && (
        <Typography variant="body2" sx={{ fontWeight: 600, color: 'text.primary', mt: 0.25 }}>
          <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500, mr: 0.5 }}>Draps :</Box>
          {sheetsLine}
        </Typography>
      )}
      {towelsLine && (
        <Typography variant="body2" sx={{ fontWeight: 600, color: 'text.primary', mt: 0.25 }}>
          <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500, mr: 0.5 }}>Serviettes :</Box>
          {towelsLine}
        </Typography>
      )}
    </Box>
  );
}

// Third block — "Disponible après ce dépôt" (specs/linen/linen-inventory-shortage-tracking.md §6.2).
// Prop `inventoryAfter` is the per-type `clean` snapshot at end-of-day on this laundry day.
// Each type with stock > 0 (i.e. tracked at all — server emits only those) gets a chip; values
// < 0 render in red with the math-minus prefix (`−2 bébé`).
function formatInventoryParts(byType, typeKeys, labels) {
  if (!byType) return [];
  const out = [];
  for (const t of typeKeys) {
    if (!(t in byType)) continue;
    const n = Number(byType[t]);
    const label = labels[t];
    const isShortage = n < 0;
    out.push({
      key: t,
      text: isShortage ? `−${Math.abs(n)} ${label(Math.abs(n))}` : `${n} ${label(n)}`,
      isShortage,
    });
  }
  return out;
}

const BED_LABELS = {
  double: (n) => (n > 1 ? 'doubles' : 'double'),
  single: (n) => (n > 1 ? 'simples' : 'simple'),
  baby: () => 'bébé',
};
const TOWEL_LABELS = {
  large: (n) => (n > 1 ? 'grandes' : 'grande'),
  medium: (n) => (n > 1 ? 'moyennes' : 'moyenne'),
  small: (n) => (n > 1 ? 'petites' : 'petite'),
  bathMat: () => 'tapis',
  bathrobe: (n) => (n > 1 ? 'peignoirs' : 'peignoir'),
};

function InventoryLine({ label, parts }) {
  if (parts.length === 0) return null;
  return (
    <Typography variant="body2" sx={{ fontWeight: 600, color: 'text.primary', mt: 0.25 }}>
      <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500, mr: 0.5 }}>{label}</Box>
      {parts.map((p, idx) => (
        <Box
          key={p.key}
          component="span"
          sx={{ color: p.isShortage ? 'error.main' : 'inherit', fontWeight: p.isShortage ? 700 : 600 }}
        >
          {idx > 0 && <Box component="span" sx={{ color: 'text.disabled', fontWeight: 400 }}> · </Box>}
          {p.text}
        </Box>
      ))}
    </Typography>
  );
}

export default function LaundryDayCard({
  data, inventoryAfter, date, isSkipped = false, onToggleSkip, manualAddition, onOpenReservation,
  editing = false, onToggleEdit, onChangeCount, saveStatus,
  onEditExtra, onDeleteExtra,
}) {
  if (!data) return null;
  // specs/linen/laundry-extra-trip.md §3.5 rule 19 — an extra trip on a free date. It cannot be skipped
  // (delete it instead), so the skip state is ignored for it.
  const isExtra = data.kind === 'extra';
  const skipped = isSkipped && !isExtra;
  const isPartial = isExtra && data.extraTrip?.pickUpAll === false;
  const leftSheets = isPartial ? formatSheets(data.leftAtLaundry) : null;
  const leftTowels = isPartial ? formatTowels(data.leftAtLaundry) : null;
  const leftLine = [leftSheets, leftTowels].filter(Boolean).join(' · ');
  const canEditExtra = isExtra && typeof onEditExtra === 'function' && Boolean(date);
  const canDeleteExtra = isExtra && typeof onDeleteExtra === 'function' && Boolean(date);
  // specs/linen/laundry-counts-explicit-option-only.md §3.2 rule 9 — stays of this window that declare
  // bed linen but carry no quantity yet. They contribute 0 to the counts above, so the card says so
  // rather than letting the operator read a number it knows is short.
  const incomplete = Array.isArray(data.dropOff?.incomplete) ? data.dropOff.incomplete : [];
  // The manual line (specs/linen/manual-laundry-additions.md) is already folded into `data` by the server;
  // here we only surface the captions + the edit affordance. It is SIGNED
  // (specs/linen/laundry-manual-removals.md §3 rule 7): the positive half is linen added to the trip, the
  // negative half is linen the operator washed himself — two different sentences, both in positive
  // numbers, so « −2 » never reaches the operator's eye.
  const manualAdded = signedHalf(manualAddition, 1);
  const manualWithdrawn = signedHalf(manualAddition, -1);
  const manualSheets = formatSheets(manualAdded);
  const manualTowels = formatTowels(manualAdded);
  const withdrawnSheets = formatSheets(manualWithdrawn);
  const withdrawnTowels = formatTowels(manualWithdrawn);
  const hasManual = Boolean(manualSheets || manualTowels);
  const hasWithdrawn = Boolean(withdrawnSheets || withdrawnTowels);
  const canEditQuantities = typeof onToggleEdit === 'function' && !skipped;
  const isEditing = canEditQuantities && editing;
  const editableTypes = Array.isArray(data.editableTypes) ? data.editableTypes : DEFAULT_TYPES;
  // specs/linen/linen-laundry-days.md rule 11 — batches dropped earlier that are not ready yet: one line per ready
  // date, as the server groups them (a partial extra trip comes with none: it keeps its own caption).
  const stillLines = Array.isArray(data.stillAtLaundry) ? data.stillAtLaundry : [];
  // §3.5 — third block: post-drop available stock. Hidden when no inventory data is provided
  // (e.g. stock untracked = nothing to display).
  const bedParts = formatInventoryParts(inventoryAfter, ['double', 'single', 'baby'], BED_LABELS);
  const towelParts = formatInventoryParts(inventoryAfter, ['large', 'medium', 'small', 'bathMat', 'bathrobe'], TOWEL_LABELS);
  const hasInventoryLine = bedParts.length + towelParts.length > 0;

  // specs/linen/skip-laundry-trip.md §3.3 — the IconButton flips the skip state via the parent's
  // handler. Optimistic UI lives in PlanningPage; this component just signals "the operator
  // clicked the toggle for THIS date".
  const canToggleSkip = !isExtra && typeof onToggleSkip === 'function' && Boolean(date);
  const handleClickSkip = canToggleSkip
    ? () => onToggleSkip(date, !skipped)
    : undefined;
  const skipTooltip = skipped
    ? 'Marquer ce voyage blanchisserie comme réalisé'
    : 'Marquer ce voyage blanchisserie comme non réalisé';

  const actions = (canEditExtra || canDeleteExtra || canEditQuantities || canToggleSkip) ? (
    <Box sx={{ display: 'flex', alignItems: 'center' }}>
      {canEditExtra && (
        <Tooltip title="Modifier le voyage exceptionnel" arrow>
          <IconButton onClick={() => onEditExtra(date)} aria-label="Modifier le voyage exceptionnel" sx={{ color: 'text.secondary', minWidth: 44, minHeight: 44 }}>
            <EditCalendarIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      {canDeleteExtra && (
        <Tooltip title="Supprimer le voyage exceptionnel" arrow>
          <IconButton onClick={() => onDeleteExtra(date)} aria-label="Supprimer le voyage exceptionnel" sx={{ color: 'text.secondary', minWidth: 44, minHeight: 44 }}>
            <DeleteOutlineIcon fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
      {canEditQuantities && (
        <Tooltip title={isEditing ? 'Terminer' : 'Modifier les quantités'} arrow>
          <IconButton onClick={() => onToggleEdit(!isEditing)} aria-label={isEditing ? 'Terminer' : 'Modifier les quantités'} sx={{ color: 'text.secondary', minWidth: 44, minHeight: 44 }}>
            {isEditing ? <CheckIcon fontSize="small" /> : <EditIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
      )}
      {canToggleSkip && (
        <Tooltip title={skipTooltip} arrow>
          <IconButton onClick={handleClickSkip} aria-label={skipTooltip} sx={{ color: 'text.secondary', minWidth: 44, minHeight: 44 }}>
            {skipped ? <EventAvailableIcon fontSize="small" /> : <EventBusyIcon fontSize="small" />}
          </IconButton>
        </Tooltip>
      )}
    </Box>
  ) : null;

  // The server's figures are the task: the detail starts open. What needs action (stays without a quantity) stays on the line.
  return (
    <PlanningLine
      data-testid={date ? `laundry-card-${date}` : undefined}
      data-kind="laundry"
      icon={<LocalLaundryServiceIcon />}
      tone="info"
      title={isExtra ? 'Voyage blanchisserie exceptionnel' : 'Linge à la blanchisserie'}
      done={skipped}
      badges={!skipped && incomplete.length > 0 ? [{ label: `${incomplete.length} séjour${incomplete.length > 1 ? 's' : ''} sans quantité de linge`, status: 'warning' }] : []}
      actions={actions}
      defaultOpen
      detail={(
        <>
        {skipped ? (
          <Typography variant="body2" sx={{ fontStyle: 'italic', color: 'text.secondary' }}>
            Voyage non réalisé — reporté au prochain voyage
          </Typography>
        ) : (
          <>
            <Stack
              direction={isEditing ? 'column' : { xs: 'column', sm: 'row' }}
              spacing={1.5}
              divider={isEditing ? undefined : <Box sx={{ display: { xs: 'none', sm: 'block' }, borderLeft: '1px solid', borderColor: 'divider' }} />}
            >
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography variant="body2" sx={{ color: 'text.secondary', fontWeight: 600 }}>
                  À apporter
                </Typography>
                <DropOffLines
                  counts={data.dropOff}
                  computed={data.dropOffComputed}
                  manual={manualAddition}
                  types={editableTypes}
                  editing={isEditing}
                  onChange={onChangeCount}
                />
                {isEditing && (
                  <Typography variant="caption" color="text.secondary" role="status" sx={{ display: 'block', mt: 0.5 }}>{saveStatus}</Typography>
                )}
              </Box>
              <SideBlock title="À récupérer" note={provenanceOf(data.pickUp)} side={data.pickUp} />
            </Stack>
            {stillLines.map((line) => (
              <Typography key={line.readyOn} variant="body2" sx={{ mt: 0.75, fontWeight: 600, color: 'text.primary' }}>
                <Box component="span" sx={{ color: 'text.secondary', fontWeight: 500, mr: 0.5 }}>
                  {`Encore à la blanchisserie · prêt ${formatDropDay(line.readyOn)} :`}
                </Box>{' '}
                {formatLinenBlock(line.counts)}
              </Typography>
            ))}
            {isPartial && (
              <Typography variant="caption" sx={{ display: 'block', mt: 0.75, fontStyle: 'italic', color: 'text.secondary' }}>
                {leftLine
                  ? `Récupération partielle — reste à la blanchisserie : ${leftLine}`
                  : 'Récupération partielle — plus rien ne reste à la blanchisserie'}
              </Typography>
            )}
            {hasManual && (
              <Typography variant="caption" sx={{ display: 'block', mt: 0.75, fontStyle: 'italic', color: 'text.secondary' }}>
                dont ajout manuel : {[manualSheets, manualTowels].filter(Boolean).join(' · ')}
              </Typography>
            )}
            {hasWithdrawn && (
              <Typography variant="caption" sx={{ display: 'block', mt: 0.25, fontStyle: 'italic', color: 'text.secondary' }}>
                dont lavé hors blanchisserie : {[withdrawnSheets, withdrawnTowels].filter(Boolean).join(' · ')}
              </Typography>
            )}
            {incomplete.length > 0 && (
              <Box sx={{ mt: 1.25, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
                <Stack direction="row" spacing={0.75} sx={{ mt: 0.75, flexWrap: 'wrap', gap: 0.75 }}>
                  {incomplete.map((r) => (
                    <Chip
                      key={r.id}
                      size="small"
                      variant="outlined"
                      color="warning"
                      label={[r.clientName, r.propertyName].filter(Boolean).join(' · ')}
                      onClick={typeof onOpenReservation === 'function' ? () => onOpenReservation(r.id) : undefined}
                    />
                  ))}
                </Stack>
              </Box>
            )}
            {hasInventoryLine && (
              <Box sx={{ mt: 1.5, pt: 1, borderTop: '1px solid', borderColor: 'divider' }}>
                <Typography variant="body2" sx={{ color: 'text.secondary', fontWeight: 600 }}>
                  Disponible après ce dépôt
                </Typography>
                <InventoryLine label="Draps :" parts={bedParts} />
                <InventoryLine label="Serviettes :" parts={towelParts} />
              </Box>
            )}
          </>
        )}
        </>
      )}
    />
  );
}
