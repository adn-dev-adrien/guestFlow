/**
 * PrivatizationCard — the composition of a privatization on the fiche (specs/reservations/domain-privatization.md
 * rules 4-8, 26, 27, §6): the party in three bands, the suggestion when beds are missing, and the sleeping plan as
 * tiles — one per property (Occupé / Bloqué seulement, its beds drawn, « Ajuster »), one per extra bed. It stands in
 * the place of the single-property guest block.
 *
 * It draws and edits a DRAFT the page keeps (`pluginDrafts`, sent as `stayComposition` on every quote and save).
 * Every number that matters — who is placed, the gaps, the suggestion and its pre-filled extra bed, the tiles' texts,
 * the refusals, the prices — is the server's: the live preview (`POST /api/privatizations/quote`, debounced) and the
 * proposed placement (`POST /api/privatizations/placement`: the fewest properties, asked again when the party, the dates
 * or the occupied set change). `draft.occupiedAuto` says the server still chooses the occupied set; flipping a
 * property's switch or opening one from the suggestion hands that choice to the operator until « Répartir automatiquement ».
 * The steppers' upper bounds are ergonomic only; the server refuses.
 *
 * It shows nothing on a fiche that has no composition.
 *
 * Props (from the `reservation.cards` slot):
 *   cardSx, contentSx   the fiche's section rhythm
 *   form, updateForm    the fiche's party fields (adults, children, babies) and dates
 *   pluginDrafts, setPluginDraft   where the composition draft lives (by plugin id; the setter takes a value or an updater)
 *   refusal             { code, field, message } of a save the composition refused, or null
 *   readOnly            the fiche cannot be edited
 *   properties          the establishment's properties (ids for a draft that is just starting)
 *   compositionRequest  `?composition=` of the address: a new fiche that asks for this plugin starts a draft
 *   placementAnchorId   the id the sleeping strip scrolls to
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, FormControlLabel, Switch, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddIcon from '@mui/icons-material/Add';
import { AttentionCard, ErrorAlert, QuantityField, StatusBadge, api } from '../sdk';
import BedStrip from './BedStrip';
import ExtraBedRow from './ExtraBedRow';
import { BANDS, BLOCKED_LABEL, OCCUPIED_LABEL, PLUGIN_ID, STEPPER_ROW_SX } from './constants';
import { publishPreview, resetPreview } from './previewStore';
import useCompositionPreview from './useCompositionPreview';

const signatureOf = (form, draft) => JSON.stringify([
  form.adults, form.children, form.babies, form.startDate, form.endDate,
  draft.occupiedAuto === true ? 'auto' : draft.properties.map((p) => [p.propertyId, p.occupied]),
]);

const PLACEMENT_DELAY_MS = 300;
const NEW_BED_LABEL = 'Couchage d\'appoint';
const TILES_SX = { display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, mb: 3 };

const startsDraft = (properties) => ({
  plugin: PLUGIN_ID,
  occupiedAuto: true,
  properties: properties.map((p) => ({ propertyId: p.id, occupied: true, adults: 0, children: 0, babies: 0 })),
  extraBeds: [],
});

const refusalsFor = (refusals, prefixes) => refusals.filter((r) => r.field && prefixes.filter(Boolean).some((prefix) => r.field === prefix || r.field.startsWith(`${prefix}.`)));

const tileSx = (occupied, extra) => (t) => ({
  display: 'grid',
  gap: 1,
  p: 1.5,
  borderRadius: 1.5,
  border: '1px solid',
  borderStyle: extra ? 'dashed' : 'solid',
  borderColor: (() => {
    if (extra) return t.palette.secondary.main;
    return occupied ? t.palette.primary.main : t.palette.divider;
  })(),
  bgcolor: occupied && !extra ? alpha(t.palette.primary.main, 0.08) : t.palette.background.paper,
  minWidth: 0,
});

function PropertyTile({
  tile, row, refusals, disabled, adjusting, onToggleAdjust, onOccupied, onAdjust,
}) {
  const refusal = refusals[0] || null;
  return (
    <Box data-testid="privatization-property-tile" sx={tileSx(tile.occupied, false)}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 1 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{tile.name}</Typography>
          <Typography variant="body2" color="text.secondary">{tile.capacityText}</Typography>
        </Box>
        <FormControlLabel
          control={<Switch checked={row.occupied} disabled={disabled} onChange={(e) => onOccupied(e.target.checked)} />}
          label={row.occupied ? OCCUPIED_LABEL : BLOCKED_LABEL}
          slotProps={{ typography: { variant: 'body2' } }}
          sx={{ mr: 0, minHeight: 44 }}
        />
      </Box>
      {tile.occupied && <BedStrip beds={tile.beds} taken={tile.taken} babyBeds={tile.babyBeds} babiesTaken={tile.babiesTaken} />}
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
      <BedStrip beds={tile.beds} taken={tile.taken} tone="secondary" />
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

export default function PrivatizationCard({
  cardSx, contentSx, form, updateForm, pluginDrafts, setPluginDraft, refusal = null, readOnly = false,
  properties = [], compositionRequest = null, placementAnchorId,
}) {
  const draft = (pluginDrafts && pluginDrafts[PLUGIN_ID]) || null;
  const setDraft = useCallback((value) => setPluginDraft(PLUGIN_ID, value), [setPluginDraft]);
  const [placing, setPlacing] = useState(false);
  const [placementError, setPlacementError] = useState('');
  const [adjusting, setAdjusting] = useState(null);
  const [editingBed, setEditingBed] = useState(null);

  // A new fiche that asks for a privatization starts its draft: the server chooses the occupied properties and places the party.
  const seededByMeRef = useRef(false);
  useEffect(() => {
    if (draft || compositionRequest !== PLUGIN_ID || !properties.length) return;
    seededByMeRef.current = true;
    setDraft(startsDraft(properties));
  }, [draft, compositionRequest, properties, setDraft]);

  const body = useMemo(() => (draft && form.startDate && form.endDate && form.startDate < form.endDate ? {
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
  const lastSignatureRef = useRef(undefined);
  const place = useCallback(async (options = {}) => {
    const { draft: current, form: currentForm } = latestRef.current;
    if (!current) return;
    setPlacing(true);
    setPlacementError('');
    try {
      const auto = !options.override && (options.auto === true || current.occupiedAuto === true);
      const answer = await api.proposePrivatizationPlacement({
        startDate: currentForm.startDate,
        endDate: currentForm.endDate,
        adults: Number(currentForm.adults || 0),
        children: Number(currentForm.children || 0),
        babies: Number(currentForm.babies || 0),
        properties: current.properties,
        extraBeds: current.extraBeds,
        occupiedFixed: !auto,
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
            ...row, occupied: typeof next.occupied === 'boolean' ? next.occupied : row.occupied, adults: next.adults, children: next.children, babies: next.babies,
          };
        }),
      };
      // An adjustment pins the set; the signature it leaves behind is already answered, a second placement would undo the adjustment.
      if (options.override) lastSignatureRef.current = signatureOf(currentForm, applied);
      setDraft((prev) => (prev ? { ...prev, occupiedAuto: applied.occupiedAuto, properties: applied.properties } : prev));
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
    properties: prev.properties.map((row, i) => (i === index ? { ...row, ...(occupied ? { occupied: true } : { occupied: false, adults: 0, children: 0, babies: 0 }) } : row)),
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
        refusals={claim(refusalsFor(refusals, [`properties.${tile.propertyId}`]))}
        disabled={readOnly}
        adjusting={adjusting === tile.propertyId}
        onToggleAdjust={() => setAdjusting((open) => (open === tile.propertyId ? null : tile.propertyId))}
        onOccupied={(occupied) => setOccupied(index, occupied)}
        onAdjust={(people) => place({ override: { propertyId: tile.propertyId, people } })}
      />
    );
  }) : [];
  const bedTiles = tiles ? tiles.extraBeds.map((tile) => {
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
  const otherRefusals = refusals.filter((r) => !claimed.has(r));

  return (
    <Card variant="outlined" sx={cardSx}>
      <CardContent sx={contentSx}>
        <Typography variant="sectionHeader" component="h2" sx={{ mb: 2 }}>Privatisation du domaine</Typography>

        <Typography variant="panelLabel" component="h3" sx={{ mb: 1 }}>Groupe</Typography>
        <Box sx={{ ...STEPPER_ROW_SX, mb: 3 }}>{bandFields}</Box>

        <Box id={placementAnchorId} sx={{ scrollMarginTop: 'calc(var(--gf-page-bar-bottom, 64px) + 48px)' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 2, mb: 1 }}>
            <Typography variant="panelLabel" component="h3">Plan de couchage</Typography>
            <Button variant="text" size="small" onClick={() => { setDraft((prev) => ({ ...prev, occupiedAuto: true })); place({ auto: true }); }} disabled={readOnly || placing} sx={{ minHeight: 44 }}>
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
        {tiles && <Box data-testid="privatization-tiles" sx={TILES_SX}>{propertyTiles}{bedTiles}</Box>}

        <Box sx={{ display: 'flex', mb: 3 }}>
          <Button variant="outlined" color="inherit" startIcon={<AddIcon />} onClick={() => addBed()} disabled={readOnly} sx={{ width: { xs: '100%', sm: 'auto' } }}>
            Ajouter un couchage
          </Button>
        </Box>

      </CardContent>
    </Card>
  );
}
