/**
 * PrivatizationCard — the composition of a privatization on the fiche (specs/reservations/domain-privatization.md
 * rules 4-8, §6): the party in three bands, one row per property (Occupé / Bloqué seulement, and who sleeps there),
 * the extra beds, and the placement status. It stands in the place of the single-property guest block.
 *
 * It draws and edits a DRAFT the page keeps (`pluginDrafts`, sent as `stayComposition` on every quote and save).
 * Every number that matters — who is placed, the gaps, the refusals, the prices — is the server's: the live preview
 * (`POST /api/privatizations/quote`, debounced) and the proposed placement (`POST /api/privatizations/placement`,
 * « Répartir automatiquement », asked again when the party or the occupied set changes). The steppers' upper bounds
 * are ergonomic only; the server refuses.
 *
 * It shows nothing on a fiche that has no composition.
 *
 * Props (from the `reservation.cards` slot):
 *   cardSx, contentSx   the fiche's section rhythm
 *   form, updateForm    the fiche's party fields (adults, children, babies) and dates
 *   pluginDrafts, setPluginDraft   where the composition draft lives (by plugin id; the setter takes a value or an updater)
 *   refusal             { code, field, message } of a save the composition refused, or null
 *   readOnly            the fiche cannot be edited
 *   properties          the establishment's properties (names and capacities for a draft that is just starting)
 *   compositionRequest  `?composition=` of the address: a new fiche that asks for this plugin starts a draft
 *   placementAnchorId   the id the sleeping counter scrolls to
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, FormControlLabel, Switch, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import { ErrorAlert, QuantityField, api } from '../sdk';
import ExtraBedRow from './ExtraBedRow';
import { BANDS, BLOCKED_LABEL, OCCUPIED_LABEL, PLUGIN_ID, PARTY_AND_STATUS_SX, STEPPER_ROW_SX } from './constants';
import { publishPreview, resetPreview } from './previewStore';
import useCompositionPreview from './useCompositionPreview';

const PLACEMENT_DELAY_MS = 300;
const NEW_BED_LABEL = 'Couchage d\'appoint';

const startsDraft = (properties) => ({
  plugin: PLUGIN_ID,
  properties: properties.map((p) => ({ propertyId: p.id, occupied: true, adults: 0, children: 0, babies: 0 })),
  extraBeds: [],
});

const refusalsFor = (refusals, prefixes) => refusals.filter((r) => r.field && prefixes.filter(Boolean).some((prefix) => r.field === prefix || r.field.startsWith(`${prefix}.`)));
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

function PropertyRow({ row, meta, refusals, disabled, onChange }) {
  const maxGuests = Number(meta.maxGuests || 0);
  const maxBabies = Number(meta.maxBabies || 0);
  const refusal = refusals[0] || null;
  return (
    <Box data-testid="privatization-property-row" sx={{ display: 'grid', gap: 1.5, py: 1.5, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0, pt: 0 } }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 2 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{meta.name}</Typography>
          <Typography variant="caption" color="text.secondary">
            {plural(maxGuests, 'couchage', 'couchages')} · {plural(maxBabies, 'lit bébé', 'lits bébé')}
          </Typography>
        </Box>
        <FormControlLabel
          control={<Switch checked={row.occupied} disabled={disabled} onChange={(e) => onChange(e.target.checked ? { occupied: true } : { occupied: false, adults: 0, children: 0, babies: 0 })} />}
          label={row.occupied ? OCCUPIED_LABEL : BLOCKED_LABEL}
          slotProps={{ typography: { variant: 'body2' } }}
          sx={{ mr: 0 }}
        />
      </Box>
      {row.occupied ? (
        <Box sx={STEPPER_ROW_SX}>
          <QuantityField label="Adultes" value={row.adults} min={0} max={Math.max(0, maxGuests - Number(row.children || 0))} onCommit={(v) => onChange({ adults: v })} disabled={disabled} fullWidth />
          <QuantityField label="Enfants" value={row.children} min={0} max={Math.max(0, maxGuests - Number(row.adults || 0))} onCommit={(v) => onChange({ children: v })} disabled={disabled} fullWidth />
          <QuantityField label="Bébés" value={row.babies} min={0} max={maxBabies} onCommit={(v) => onChange({ babies: v })} disabled={disabled} fullWidth />
        </Box>
      ) : (
        <Typography variant="caption" color="text.secondary">Fermé aux autres, personne n'y dort, pas de ménage.</Typography>
      )}
      {refusal && <Typography variant="caption" role="alert" sx={{ color: 'error.text' }}>{refusal.message}</Typography>}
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

  // A new fiche that asks for a privatization starts its draft: every property occupied, nobody placed yet.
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
  const place = useCallback(async () => {
    const { draft: current, form: currentForm } = latestRef.current;
    if (!current) return;
    setPlacing(true);
    setPlacementError('');
    try {
      const answer = await api.proposePrivatizationPlacement({
        startDate: currentForm.startDate,
        endDate: currentForm.endDate,
        adults: Number(currentForm.adults || 0),
        children: Number(currentForm.children || 0),
        babies: Number(currentForm.babies || 0),
        properties: current.properties,
        extraBeds: current.extraBeds,
      });
      const proposed = (answer && answer.placed) || [];
      setDraft((prev) => (prev ? {
        ...prev,
        properties: prev.properties.map((row) => {
          const next = proposed.find((p) => Number(p.propertyId) === Number(row.propertyId));
          return next ? { ...row, adults: next.adults, children: next.children, babies: next.babies } : row;
        }),
      } : prev));
    } catch (err) {
      setPlacementError(err.message || 'La répartition n\'a pas pu être proposée.');
    } finally {
      setPlacing(false);
    }
  }, [setDraft]);

  // The server re-proposes the placement when the party or the set of occupied properties moves — not for each
  // number the operator types in a property (that is theirs), and not for a fiche that was just opened.
  const partySignature = draft ? JSON.stringify([form.adults, form.children, form.babies, draft.properties.map((p) => [p.propertyId, p.occupied])]) : null;
  const lastSignatureRef = useRef(undefined);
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

  const metaById = new Map(properties.map((p) => [Number(p.id), { propertyId: Number(p.id), name: p.name, maxGuests: p.maxGuests, maxBabies: p.maxBabies }]));
  const metaOf = (propertyId) => metaById.get(Number(propertyId)) || { propertyId, name: `Logement ${propertyId}`, maxGuests: 0, maxBabies: 0 };
  const bedProperties = draft.properties.map((row) => metaOf(row.propertyId));

  const refusals = [
    ...((preview.data && preview.data.refusals) || []),
    ...(refusal && !((preview.data && preview.data.refusals) || []).some((r) => r.message === refusal.message) ? [refusal] : []),
  ];
  const claimed = new Set();
  const claim = (list) => { list.forEach((r) => claimed.add(r)); return list; };
  const placement = preview.data && preview.data.placement;
  const gaps = placement ? BANDS.map(({ key }) => placement[key] && placement[key].gapText).filter(Boolean) : [];
  const remedies = placement ? [...new Set(BANDS.map(({ key }) => placement[key] && placement[key].remedy).filter(Boolean))] : [];

  const patchRow = (index, patch) => setDraft((prev) => ({ ...prev, properties: prev.properties.map((row, i) => (i === index ? { ...row, ...patch } : row)) }));
  const patchBed = (index, patch) => setDraft((prev) => ({ ...prev, extraBeds: prev.extraBeds.map((bed, i) => (i === index ? { ...bed, ...patch } : bed)) }));
  const addBed = () => setDraft((prev) => ({
    ...prev,
    extraBeds: [...prev.extraBeds, { propertyId: prev.properties[0] ? prev.properties[0].propertyId : null, label: NEW_BED_LABEL, beds: 2, adults: 0, children: 0, pricePerPersonNight: 0 }],
  }));
  const removeBed = (index) => {
    bedKeysRef.current.splice(index, 1);
    setDraft((prev) => ({ ...prev, extraBeds: prev.extraBeds.filter((_, i) => i !== index) }));
  };

  const partyRefusal = (band) => claim(refusalsFor(refusals, [band]))[0] || null;
  // An unsaved bed has no id: it gets a key that follows it when a line above is removed, so the price being typed stays on its own line.
  const bedKeyAt = (index) => {
    if (!bedKeysRef.current[index]) bedKeysRef.current[index] = `new-${bedKeyCounterRef.current += 1}`;
    return bedKeysRef.current[index];
  };
  const rows = draft.properties.map((row, index) => (
    <PropertyRow
      key={row.propertyId}
      row={row}
      meta={metaOf(row.propertyId)}
      refusals={claim(refusalsFor(refusals, [`properties.${row.propertyId}`]))}
      disabled={readOnly}
      onChange={(patch) => patchRow(index, patch)}
    />
  ));
  const beds = draft.extraBeds.map((bed, index) => (
    <ExtraBedRow
      key={bed.id != null ? `bed-${bed.id}` : bedKeyAt(index)}
      bed={bed}
      properties={bedProperties}
      refusals={claim(refusalsFor(refusals, [`extraBeds.${index}`, bed.id != null ? `extraBeds.${bed.id}` : null]))}
      disabled={readOnly}
      onChange={(patch) => patchBed(index, patch)}
      onRemove={() => removeBed(index)}
    />
  ));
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
  const otherRefusals = refusals.filter((r) => !claimed.has(r));

  return (
    <Card variant="outlined" sx={cardSx}>
      <CardContent sx={contentSx}>
        <Typography variant="sectionHeader" component="h2" sx={{ mb: 2 }}>Privatisation du domaine</Typography>

        <Box sx={{ ...PARTY_AND_STATUS_SX, mb: 3 }}>
          <Box>
        <Typography variant="panelLabel" component="h3" sx={{ mb: 1 }}>Groupe</Typography>
        <Box sx={STEPPER_ROW_SX}>{bandFields}</Box>

          </Box>
        <Box id={placementAnchorId} sx={{ scrollMarginTop: 'calc(var(--gf-page-bar-bottom, 64px) + 48px)' }}>
          <Typography variant="panelLabel" component="h3" sx={{ mb: 1 }}>Couchage du groupe</Typography>
          {preview.failed && <ErrorAlert message="Le décompte des couchages n'est pas à jour." onRetry={preview.retry} sx={{ mb: 1 }} />}
          {placement && !preview.failed && (gaps.length > 0 ? (
            <Alert severity="error" sx={{ mb: 1 }}>
              {gaps.map((gap) => <Box key={gap}>{gap}</Box>)}
              {remedies.map((remedy) => <Box key={remedy} sx={{ mt: 0.5 }}>{remedy}</Box>)}
            </Alert>
          ) : (
            <Alert severity="success" sx={{ mb: 1 }}>
              {`Tout le monde est couché : ${plural(placement.adults.party, 'adulte', 'adultes')}, ${plural(placement.children.party, 'enfant', 'enfants')}, ${plural(placement.babies.party, 'bébé', 'bébés')}.`}
            </Alert>
          ))}
          {otherRefusals.map((r) => <Alert key={`${r.code}-${r.message}`} severity="error" sx={{ mb: 1 }}>{r.message}</Alert>)}
          {placementError && <Alert severity="error" sx={{ mb: 1 }}>{placementError}</Alert>}
          <Button variant="text" onClick={place} disabled={readOnly || placing}>Répartir automatiquement</Button>
        </Box>
        </Box>

        <Typography variant="panelLabel" component="h3" sx={{ mb: 1 }}>Logements — tous inclus</Typography>
        <Box sx={{ mb: 3 }}>{rows}</Box>

        <Typography variant="panelLabel" component="h3" sx={{ mb: 0.5 }}>Couchages d'appoint</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
          Chambres habituellement non louées, ouvertes pour l'événement. Pas de taxe de séjour.
        </Typography>
        <Box>{beds}</Box>
        <Box sx={{ display: 'flex', mt: 1.5, mb: 3 }}>
          <Button variant="outlined" color="inherit" startIcon={<AddIcon />} onClick={addBed} disabled={readOnly} sx={{ width: { xs: '100%', sm: 'auto' } }}>
            Ajouter un couchage
          </Button>
        </Box>

      </CardContent>
    </Card>
  );
}
