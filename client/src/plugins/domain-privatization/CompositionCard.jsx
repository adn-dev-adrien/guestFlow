/**
 * CompositionCard — the composition of the stay on the fiche (specs/reservations/multi-property-stays.md rules 2, 3, 7-9; domain-privatization.md
 * rules 4-8, 26, 27): the party in three bands, the suggestion when beds are missing, and the sleeping plan as tiles. It stands in the place of the
 * single-property guest block, right after « Séjour ».
 *
 * Two modes, `draft.mode`:
 *   'privatization'  one tile per property (Occupé / Bloqué seulement switch, « Ajuster »), then one tile per extra bed;
 *   'multi'          one tile per property with an « Inclure » checkbox and « Ajuster »; a property taken over the dates is greyed with
 *                    « Pris par … » and cannot be ticked; no extra bed.
 * A tile reads the server's texts only (name, capacity, bed inventory); no bed is drawn.
 *
 * It draws and edits a DRAFT the page keeps (`pluginDrafts`, sent as `stayComposition` on every quote and save). Every number that matters — who is
 * placed, the gaps, the suggestion, the tiles' texts, the refusals, the prices — is the server's: the live preview (`POST /api/privatizations/quote`,
 * debounced) and the proposed placement (`POST /api/privatizations/placement`). In a privatization `draft.occupiedAuto` says the server still chooses
 * the occupied set; flipping a switch or opening a property from the suggestion hands that choice to the operator until « Répartir automatiquement ».
 * The steppers' upper bounds are ergonomic only; the server refuses. Rule 32 — a property tile that carries `cots` shows its « Lits bébé » counter (the number
 * is the draft row's `babyBeds`, null until typed; the bound, the price and the helper are the server's) and the note the placement answer leaves when it lowers one.
 *
 * It shows nothing on a fiche that has no composition.
 *
 * Props (from the `reservation.compositionCard` slot):
 *   cardSx, contentSx   the fiche's section rhythm
 *   form, updateForm    the fiche's party fields (adults, children, babies) and dates
 *   pluginDrafts, setPluginDraft   where the composition draft lives (by plugin id; the setter takes a value or an updater)
 *   refusal             { code, field, message } of a save the composition refused, or null
 *   readOnly            the fiche cannot be edited
 *   properties          the establishment's properties (ids and sizes for a draft that is just starting)
 *   compositionRequest  { plugin, mode, seq } — the operator's choice in « Logement » (or the address's `?composition=`): a new `seq` for this plugin
 *                       starts the draft of that mode
 *   placementAnchorId   the id the sleeping strip scrolls to
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Checkbox, FormControlLabel, Switch, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import { AttentionCard, ErrorAlert, QuantityField, StatusBadge, api } from '../sdk';
import ExtraBedRow from './ExtraBedRow';
import { BANDS, BLOCKED_LABEL, OCCUPIED_LABEL, PLUGIN_ID, STEPPER_ROW_SX } from './constants';
import { publishPreview, resetPreview } from './previewStore';
import useCompositionPreview from './useCompositionPreview';

const modeOf = (draft) => (draft && draft.mode === 'multi' ? 'multi' : 'privatization');

const signatureOf = (form, draft) => JSON.stringify([
  modeOf(draft), form.adults, form.children, form.babies, form.startDate, form.endDate,
  draft.occupiedAuto === true ? 'auto' : draft.properties.map((p) => [p.propertyId, p.occupied]),
]);

const PLACEMENT_DELAY_MS = 300;
const NEW_BED_LABEL = 'Couchage d’appoint';
const TILES_SX = { display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, mb: 3 };

// A privatization starts with every property occupied and the server choosing the set; a multi fiche starts with the largest property chosen (the
// operator ticks the others, or takes the suggestion).
const startsDraft = (properties, mode) => {
  if (mode !== 'multi') {
    return {
      plugin: PLUGIN_ID,
      mode: 'privatization',
      occupiedAuto: true,
      properties: properties.map((p) => ({ propertyId: p.id, occupied: true, adults: 0, children: 0, babies: 0 })),
      extraBeds: [],
    };
  }
  const largest = properties.reduce((best, p) => (!best || Number(p.maxGuests || 0) > Number(best.maxGuests || 0) ? p : best), null);
  return {
    plugin: PLUGIN_ID,
    mode: 'multi',
    occupiedAuto: false,
    properties: properties.map((p) => ({ propertyId: p.id, occupied: Boolean(largest) && p.id === largest.id, adults: 0, children: 0, babies: 0 })),
    extraBeds: [],
  };
};

const MONTH_DAY = { day: 'numeric', month: 'long' };
// « du 14 au 17 mai » — presentation of the two dates the server gave (the dates themselves are the server's).
const takenSentence = ({ label, startDate, endDate }) => {
  const from = new Date(`${String(startDate).slice(0, 10)}T12:00:00`);
  const to = new Date(`${String(endDate).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return `Pris par ${label}`;
  const sameMonth = from.getMonth() === to.getMonth() && from.getFullYear() === to.getFullYear();
  const start = sameMonth ? String(from.getDate()) : from.toLocaleDateString('fr-FR', MONTH_DAY);
  return `Pris par ${label} du ${start} au ${to.toLocaleDateString('fr-FR', MONTH_DAY)}`;
};

const refusalsFor = (refusals, prefixes) => refusals.filter((r) => r.field && prefixes.filter(Boolean).some((prefix) => r.field === prefix || r.field.startsWith(`${prefix}.`)));

const tileSx = (occupied, extra, taken = false) => (t) => ({
  display: 'grid',
  gap: 1,
  p: 1.5,
  borderRadius: 1.5,
  border: '1px solid',
  borderStyle: extra ? 'dashed' : 'solid',
  borderColor: (() => {
    if (extra) return t.palette.secondary.main;
    return occupied && !taken ? t.palette.primary.main : t.palette.divider;
  })(),
  bgcolor: (() => {
    if (taken) return t.palette.action.disabledBackground;
    return occupied && !extra ? alpha(t.palette.primary.main, 0.08) : t.palette.background.paper;
  })(),
  minWidth: 0,
});

const isCotRefusal = (r) => /\.babyBeds$/.test(r.field || '');

function PropertyTile({
  tile, row, multi, refusals, disabled, adjusting, cotsNote, onToggleAdjust, onOccupied, onAdjust, onCots,
}) {
  // Rule 32 — the « Lits bébé » refusal speaks under its own counter; the tile's other refusals stay at its foot.
  const cotRefusal = refusals.find(isCotRefusal) || null;
  const refusal = refusals.find((r) => !isCotRefusal(r)) || null;
  const { cots } = tile;
  const taken = Boolean(tile.takenBy);
  // A property taken over the dates cannot be ticked; one already ticked can still be released.
  const checkDisabled = disabled || (taken && !row.occupied);
  return (
    <Box data-testid="privatization-property-tile" data-taken={taken ? 'true' : undefined} sx={tileSx(tile.occupied, false, taken)}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 1 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{tile.name}</Typography>
          <Typography variant="body2" color="text.secondary">{tile.capacityText}</Typography>
          {tile.inventoryText && <Typography variant="body2" color="text.secondary">{tile.inventoryText}</Typography>}
        </Box>
        {multi ? (
          <FormControlLabel
            control={<Checkbox checked={row.occupied} disabled={checkDisabled} onChange={(e) => onOccupied(e.target.checked)} />}
            label="Inclure"
            slotProps={{ typography: { variant: 'body2' } }}
            sx={{ mr: 0, minHeight: 44 }}
          />
        ) : (
          <FormControlLabel
            control={<Switch checked={row.occupied} disabled={disabled} onChange={(e) => onOccupied(e.target.checked)} />}
            label={row.occupied ? OCCUPIED_LABEL : BLOCKED_LABEL}
            slotProps={{ typography: { variant: 'body2' } }}
            sx={{ mr: 0, minHeight: 44 }}
          />
        )}
      </Box>
      {taken && <Typography variant="body2" color="text.secondary">{takenSentence(tile.takenBy)}</Typography>}
      {cots && (
        <QuantityField
          label="Lits bébé"
          value={cots.value}
          min={0}
          max={cots.max}
          onCommit={onCots}
          disabled={disabled}
          error={Boolean(cotRefusal)}
          helperText={(cotRefusal && cotRefusal.message) || cotsNote || cots.helper}
          fullWidth
        />
      )}
      {tile.occupied && !disabled && (
        <Box>
          <Button size="small" variant="text" onClick={onToggleAdjust} aria-expanded={adjusting} sx={{ minHeight: 44 }}>
            {adjusting ? 'Fermer' : 'Ajuster'}
          </Button>
          {adjusting && (
            <Box sx={{ display: 'grid', gap: 0.5, pt: 1, borderTop: 1, borderColor: 'divider' }}>
              <QuantityField label="Personnes ici" value={tile.taken} min={0} max={tile.beds} onCommit={onAdjust} fullWidth />
              <Typography variant="caption" color="text.secondary">Les autres sont replacés automatiquement.</Typography>
            </Box>
          )}
        </Box>
      )}
      {refusal && <Typography variant="caption" role="alert" sx={{ color: 'error.text' }}>{refusal.message}</Typography>}
    </Box>
  );
}

function ExtraBedTile({
  tile, bed, properties, refusals, disabled, editing, onToggleEdit, onChange, onRemove,
}) {
  const refusal = refusals[0] || null;
  return (
    <Box data-testid="extra-bed-tile" sx={tileSx(true, true)}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 1 }}>
        <Box sx={{ minWidth: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 1 }}>
            <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{tile.label}</Typography>
            <StatusBadge status="warning" label="Appoint" />
          </Box>
          <Typography variant="body2" color="text.secondary">{tile.capacityText}</Typography>
          <Typography variant="body2" color="text.secondary">{tile.priceText}</Typography>
        </Box>
        {!disabled && <Button size="small" variant="text" color="error" onClick={onRemove} aria-label={`Retirer ${tile.label}`} sx={{ minHeight: 44 }}>Retirer</Button>}
      </Box>
      {!disabled && (
        <Box>
          <Button size="small" variant="text" onClick={onToggleEdit} aria-expanded={editing} sx={{ minHeight: 44 }}>
            {editing ? 'Fermer' : 'Modifier'}
          </Button>
          {editing && <ExtraBedRow bed={bed} properties={properties} refusals={refusals} onChange={onChange} onRemove={onRemove} />}
        </Box>
      )}
      {refusal && !editing && <Typography variant="caption" role="alert" sx={{ color: 'error.text' }}>{refusal.message}</Typography>}
    </Box>
  );
}

export default function CompositionCard({
  cardSx, contentSx, form, updateForm, pluginDrafts, setPluginDraft, refusal = null, readOnly = false,
  properties = [], compositionRequest = null, placementAnchorId,
}) {
  const draft = (pluginDrafts && pluginDrafts[PLUGIN_ID]) || null;
  const setDraft = useCallback((value) => setPluginDraft(PLUGIN_ID, value), [setPluginDraft]);
  const [placing, setPlacing] = useState(false);
  const [placementError, setPlacementError] = useState('');
  const [adjusting, setAdjusting] = useState(null);
  const [editingBed, setEditingBed] = useState(null);
  // Rule 32 — « Ramené à N : … », the server's note when it lowered a typed number; it lasts until the next placement answer or the next typing.
  const [cotNotes, setCotNotes] = useState({});

  const mode = modeOf(draft);
  const multi = mode === 'multi';

  // The operator's choice in « Logement » (a new `seq`) starts the draft of that mode: the party and the dates stay, the placement is asked at once.
  const seededByMeRef = useRef(false);
  const startedSeqRef = useRef(null);
  const lastSignatureRef = useRef(undefined);
  useEffect(() => {
    if (!compositionRequest || compositionRequest.plugin !== PLUGIN_ID || !properties.length) return;
    if (startedSeqRef.current === compositionRequest.seq) return;
    startedSeqRef.current = compositionRequest.seq;
    if (draft && modeOf(draft) === compositionRequest.mode) return;
    seededByMeRef.current = true;
    lastSignatureRef.current = null;
    setDraft(startsDraft(properties, compositionRequest.mode));
  }, [draft, compositionRequest, properties, setDraft]);

  const body = useMemo(() => (draft && form.startDate && form.endDate && form.startDate < form.endDate ? {
    mode: modeOf(draft),
    startDate: form.startDate,
    endDate: form.endDate,
    adults: Number(form.adults || 0),
    children: Number(form.children || 0),
    babies: Number(form.babies || 0),
    properties: draft.properties,
    extraBeds: draft.extraBeds,
  } : null), [draft, form.startDate, form.endDate, form.adults, form.children, form.babies]);

  const preview = useCompositionPreview(body);
  useEffect(() => {
    publishPreview({ data: preview.data, pending: preview.pending, failed: preview.failed });
  }, [preview.data, preview.pending, preview.failed]);
  useEffect(() => resetPreview, []);

  const latestRef = useRef({});
  latestRef.current = { draft, form };
  // `options.auto` hands the choice of the occupied set back to the server; `options.override` is « Ajuster » (`{ propertyId, people }`).
  const place = useCallback(async (options = {}) => {
    const { draft: current, form: currentForm } = latestRef.current;
    if (!current) return;
    setPlacing(true);
    setPlacementError('');
    try {
      const placingMulti = modeOf(current) === 'multi';
      const auto = !placingMulti && !options.override && (options.auto === true || current.occupiedAuto === true);
      // « Répartir automatiquement » in multi: the chosen set stays, the rows give back their people so the server places the party afresh.
      const release = placingMulti && options.auto === true;
      const answer = await api.proposePrivatizationPlacement({
        mode: modeOf(current),
        startDate: currentForm.startDate,
        endDate: currentForm.endDate,
        adults: Number(currentForm.adults || 0),
        children: Number(currentForm.children || 0),
        babies: Number(currentForm.babies || 0),
        properties: release ? current.properties.map((row) => ({ ...row, adults: 0, children: 0, babies: 0 })) : current.properties,
        extraBeds: placingMulti ? [] : current.extraBeds,
        occupiedFixed: !auto,
        // « Répartir automatiquement » puts every property back to one cot per baby (rule 32).
        ...(options.auto === true ? { resetBabyBeds: true } : {}),
        ...(options.override ? { override: options.override } : {}),
      });
      const proposed = (answer && answer.placed) || [];
      const applied = {
        ...current,
        occupiedAuto: auto,
        properties: current.properties.map((row) => {
          const next = proposed.find((p) => Number(p.propertyId) === Number(row.propertyId));
          if (!next) return row;
          return {
            ...row,
            occupied: typeof next.occupied === 'boolean' ? next.occupied : row.occupied,
            adults: next.adults,
            children: next.children,
            babies: next.babies,
            babyBeds: next.babyBeds ?? null,
            // « Répartir automatiquement » puts every property's beds back to the server's suggestion (composed-stay-shared-options rule 13).
            ...(options.auto === true ? { doubleBeds: null, singleBeds: null } : {}),
          };
        }),
      };
      // An adjustment pins the set; the signature it leaves behind is already answered, a second placement would undo the adjustment.
      if (options.override) lastSignatureRef.current = signatureOf(currentForm, applied);
      setDraft((prev) => (prev ? { ...prev, occupiedAuto: applied.occupiedAuto, properties: applied.properties } : prev));
      setCotNotes(Object.fromEntries(proposed.filter((p) => p.babyBedsNote).map((p) => [Number(p.propertyId), p.babyBedsNote])));
    } catch (err) {
      setPlacementError(err.message || 'La répartition n\'a pas pu être proposée.');
    } finally {
      setPlacing(false);
    }
  }, [setDraft]);

  // The server re-proposes the placement when the party, the dates or the set of occupied properties moves — not for a fiche that was just opened. While
  // the server chooses the set, its own answer changing `occupied` is not a reason to ask again.
  const partySignature = draft ? signatureOf(form, draft) : null;
  const bedKeysRef = useRef([]);
  const bedKeyCounterRef = useRef(0);
  const hasDraft = Boolean(draft);
  useEffect(() => {
    if (!hasDraft || readOnly) return undefined;
    if (lastSignatureRef.current === undefined) lastSignatureRef.current = seededByMeRef.current ? null : partySignature;
    if (partySignature === lastSignatureRef.current) return undefined;
    const timer = setTimeout(() => { lastSignatureRef.current = partySignature; place(); }, PLACEMENT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [hasDraft, readOnly, partySignature, place]);

  if (!draft) return null;

  const metaById = new Map(properties.map((p) => [Number(p.id), { propertyId: Number(p.id), name: p.name }]));
  const metaOf = (propertyId) => metaById.get(Number(propertyId)) || { propertyId, name: `Logement ${propertyId}` };
  const bedProperties = draft.properties.map((row) => metaOf(row.propertyId));

  const refusals = [
    ...((preview.data && preview.data.refusals) || []),
    ...(refusal && !((preview.data && preview.data.refusals) || []).some((r) => r.message === refusal.message) ? [refusal] : []),
  ];
  const claimed = new Set();
  const claim = (list) => { list.forEach((r) => claimed.add(r)); return list; };
  const tiles = preview.data && preview.data.tiles;
  const suggestion = preview.data && preview.data.suggestion;

  const patchRow = (index, patch) => setDraft((prev) => ({ ...prev, properties: prev.properties.map((row, i) => (i === index ? { ...row, ...patch } : row)) }));
  const patchBed = (index, patch) => setDraft((prev) => ({ ...prev, extraBeds: prev.extraBeds.map((bed, i) => (i === index ? { ...bed, ...patch } : bed)) }));
  const addBed = (bed) => setDraft((prev) => ({
    ...prev,
    extraBeds: [...prev.extraBeds, bed || { propertyId: prev.properties[0] ? prev.properties[0].propertyId : null, label: NEW_BED_LABEL, beds: 2, adults: 0, children: 0, pricePerPersonNight: 0 }],
  }));
  const removeBed = (index) => {
    bedKeysRef.current.splice(index, 1);
    setEditingBed(null);
    setDraft((prev) => ({ ...prev, extraBeds: prev.extraBeds.filter((_, i) => i !== index) }));
  };
  const setOccupied = (index, occupied) => setDraft((prev) => ({
    ...prev,
    occupiedAuto: false,
    properties: prev.properties.map((row, i) => (i === index ? { ...row, ...(occupied ? { occupied: true } : { occupied: false, adults: 0, children: 0, babies: 0, babyBeds: null }) } : row)),
  }));
  const act = (action) => {
    if (action.kind === 'openProperty') {
      const index = draft.properties.findIndex((row) => Number(row.propertyId) === Number(action.propertyId));
      if (index >= 0) setOccupied(index, true);
    } else if (action.kind === 'addExtraBed') {
      addBed({ ...action.extraBed });
    }
  };

  const partyRefusal = (band) => claim(refusalsFor(refusals, [band]))[0] || null;
  // An unsaved bed has no id: it gets a key that follows it when a line above is removed, so the price being typed stays on its own line.
  const bedKeyAt = (index) => {
    if (!bedKeysRef.current[index]) bedKeysRef.current[index] = `new-${bedKeyCounterRef.current += 1}`;
    return bedKeysRef.current[index];
  };
  const bandFields = BANDS.map(({ key, label }) => {
    const hint = key === 'children' ? ' · 2–17 ans' : (key === 'babies' ? ' · moins de 2 ans' : '');
    const bandRefusal = partyRefusal(key);
    return (
      <QuantityField
        key={key}
        label={`${label}${hint}`}
        value={form[key]}
        min={0}
        onCommit={(v) => updateForm({ [key]: v })}
        disabled={readOnly}
        error={Boolean(bandRefusal)}
        helperText={bandRefusal ? bandRefusal.message : undefined}
        fullWidth
      />
    );
  });

  const propertyTiles = tiles ? tiles.properties.map((tile) => {
    const index = draft.properties.findIndex((row) => Number(row.propertyId) === Number(tile.propertyId));
    if (index < 0) return null;
    const row = draft.properties[index];
    return (
      <PropertyTile
        key={tile.propertyId}
        tile={tile}
        row={row}
        multi={multi}
        refusals={claim(refusalsFor(refusals, [`properties.${tile.propertyId}`]))}
        disabled={readOnly}
        adjusting={adjusting === tile.propertyId}
        cotsNote={cotNotes[tile.propertyId]}
        onCots={(value) => {
          setCotNotes(({ [tile.propertyId]: _dropped, ...rest }) => rest);
          patchRow(index, { babyBeds: value });
        }}
        onToggleAdjust={() => setAdjusting((open) => (open === tile.propertyId ? null : tile.propertyId))}
        onOccupied={(occupied) => setOccupied(index, occupied)}
        onAdjust={(people) => place({ override: { propertyId: tile.propertyId, people } })}
      />
    );
  }) : [];
  const bedTiles = tiles && !multi ? (tiles.extraBeds || []).map((tile) => {
    const bed = draft.extraBeds[tile.index];
    if (!bed) return null;
    const key = bed.id != null ? `bed-${bed.id}` : bedKeyAt(tile.index);
    return (
      <ExtraBedTile
        key={key}
        tile={tile}
        bed={bed}
        properties={bedProperties}
        refusals={claim(refusalsFor(refusals, [`extraBeds.${tile.index}`, bed.id != null ? `extraBeds.${bed.id}` : null]))}
        disabled={readOnly}
        editing={editingBed === key}
        onToggleEdit={() => setEditingBed((open) => (open === key ? null : key))}
        onChange={(patch) => patchBed(tile.index, patch)}
        onRemove={() => removeBed(tile.index)}
      />
    );
  }) : [];
  // Without dates the server has no tiles to answer: a multi fiche still lets the operator tick its properties.
  const bareTiles = !tiles && multi ? draft.properties.map((row, index) => (
    <Box key={row.propertyId} data-testid="privatization-property-tile" sx={tileSx(row.occupied, false)}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', columnGap: 1 }}>
        <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{metaOf(row.propertyId).name}</Typography>
        <FormControlLabel
          control={<Checkbox checked={row.occupied} disabled={readOnly} onChange={(e) => setOccupied(index, e.target.checked)} />}
          label="Inclure"
          slotProps={{ typography: { variant: 'body2' } }}
          sx={{ mr: 0, minHeight: 44 }}
        />
      </Box>
    </Box>
  )) : [];
  const otherRefusals = refusals.filter((r) => !claimed.has(r));

  return (
    <Card variant="outlined" sx={cardSx}>
      <CardContent sx={contentSx}>
        <Typography variant="sectionHeader" component="h2" sx={{ mb: 2 }}>{multi ? 'Logements de la fiche' : 'Privatisation du domaine'}</Typography>

        <Typography variant="panelLabel" component="h3" sx={{ mb: 1 }}>Groupe</Typography>
        <Box sx={{ ...STEPPER_ROW_SX, mb: 3 }}>{bandFields}</Box>

        <Box id={placementAnchorId} sx={{ scrollMarginTop: 'calc(var(--gf-page-bar-bottom, 64px) + 48px)' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 2, mb: 1 }}>
            <Typography variant="panelLabel" component="h3">Plan de couchage</Typography>
            <Button variant="text" size="small" onClick={() => { if (!multi) setDraft((prev) => ({ ...prev, occupiedAuto: true })); place({ auto: true }); }} disabled={readOnly || placing} sx={{ minHeight: 44 }}>
              Répartir automatiquement
            </Button>
          </Box>
          {preview.failed && <ErrorAlert message="Le décompte des couchages n'est pas à jour." onRetry={preview.retry} sx={{ mb: 1 }} />}
          {suggestion && !preview.failed && (
            <AttentionCard
              attention={{ key: 'privatization-suggestion', severity: 'todo', count: suggestion.missing, title: suggestion.text }}
              actions={readOnly ? [] : suggestion.actions.map((action, index) => ({
                label: action.label, onClick: () => act(action), primary: action.kind === 'addExtraBed' && index === suggestion.actions.length - 1,
              }))}
            />
          )}
          {otherRefusals.map((r) => <Alert key={`${r.code}-${r.message}`} severity="error" sx={{ mb: 1 }}>{r.message}</Alert>)}
          {placementError && <Alert severity="error" sx={{ mb: 1 }}>{placementError}</Alert>}
        </Box>

        {!body && <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>Les dates donnent le plan de couchage.</Typography>}
        {body && !tiles && !preview.failed && <Typography variant="body2" color="text.secondary" role="status" sx={{ mb: 3 }}>Calcul du plan de couchage…</Typography>}
        {(tiles || bareTiles.length > 0) && <Box data-testid="privatization-tiles" sx={TILES_SX}>{tiles ? <>{propertyTiles}{bedTiles}</> : bareTiles}</Box>}

        {!multi && (
          <Box sx={{ display: 'flex', mb: 3 }}>
            <Button variant="outlined" color="inherit" startIcon={<AddIcon />} onClick={() => addBed()} disabled={readOnly} sx={{ width: { xs: '100%', sm: 'auto' } }}>
              Ajouter un couchage
            </Button>
          </Box>
        )}

      </CardContent>
    </Card>
  );
}
