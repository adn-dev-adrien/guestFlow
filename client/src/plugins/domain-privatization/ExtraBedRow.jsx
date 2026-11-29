/**
 * ExtraBedRow — one « couchage d'appoint » of a privatization (specs/reservations/domain-privatization.md rule 6): a room
 * the domain does not normally rent, opened for the event. A label, the property it belongs to, a number of beds,
 * the adults and children placed on them, a price per person and night (≥ 0, may be 0). Babies are never placed here.
 *
 * Nothing is decided here: the steppers stop at the bed count as an ergonomic bound, and a refusal the server sends
 * (`refusals`, from the live preview or a refused save) shows on the line itself.
 *
 * Props:
 *   bed         { id?, propertyId, label, beds, adults, children, pricePerPersonNight }
 *   properties  [{ propertyId, name }] the properties a bed can belong to
 *   refusals    [{ code, field, message }] the server's refusals about this line
 *   disabled    the fiche is read-only
 *   onChange    (patch) => void
 *   onRemove    () => void
 */
import React, { useEffect, useId, useState } from 'react';
import { Box, FormControl, IconButton, InputAdornment, InputLabel, MenuItem, Select, TextField, Tooltip, Typography } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import { QuantityField } from '../sdk';

const PRICE_HINT = 'Montant ≥ 0';
const asNumber = (raw) => Number(String(raw).trim().replace(',', '.'));
const priceIsValid = (raw) => String(raw).trim() !== '' && Number.isFinite(asNumber(raw)) && asNumber(raw) >= 0;
const asText = (value) => String(value ?? 0).replace('.', ',');

export default function ExtraBedRow({ bed, properties, refusals = [], disabled = false, onChange, onRemove }) {
  const [price, setPrice] = useState(asText(bed.pricePerPersonNight));
  useEffect(() => {
    setPrice((current) => (asNumber(current) === Number(bed.pricePerPersonNight) ? current : asText(bed.pricePerPersonNight)));
  }, [bed.pricePerPersonNight]);

  const priceInvalid = !priceIsValid(price);
  const refusal = refusals[0] || null;
  const beds = Number(bed.beds || 0);
  const labelId = useId();

  return (
    <Box data-testid="extra-bed-row" sx={{ display: 'grid', gap: 1.5, py: 1.5, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0, pt: 0 } }}>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'minmax(0, 2fr) minmax(0, 2fr) minmax(0, 1fr)' }, gap: 1.5, alignItems: 'start' }}>
        <TextField
          label="Libellé"
          value={bed.label}
          onChange={(e) => onChange({ label: e.target.value })}
          disabled={disabled}
          fullWidth
          slotProps={{ htmlInput: { maxLength: 60 } }}
        />
        <FormControl fullWidth disabled={disabled}>
          <InputLabel id={labelId}>Logement</InputLabel>
          <Select labelId={labelId} label="Logement" value={bed.propertyId} onChange={(e) => onChange({ propertyId: Number(e.target.value) })}>
            {properties.map((p) => <MenuItem key={p.propertyId} value={p.propertyId}>{p.name}</MenuItem>)}
          </Select>
        </FormControl>
        <QuantityField label="Lits" value={bed.beds} min={1} onCommit={(value) => onChange({ beds: value })} disabled={disabled} fullWidth />
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(3, minmax(0, 1fr)) auto' }, gap: 1.5, alignItems: 'start' }}>
        <QuantityField
          label="Adultes"
          value={bed.adults}
          min={0}
          max={Math.max(0, beds - Number(bed.children || 0))}
          onCommit={(value) => onChange({ adults: value })}
          disabled={disabled}
          fullWidth
        />
        <QuantityField
          label="Enfants"
          value={bed.children}
          min={0}
          max={Math.max(0, beds - Number(bed.adults || 0))}
          onCommit={(value) => onChange({ children: value })}
          disabled={disabled}
          fullWidth
        />
        <TextField
          label="Prix / pers. / nuit"
          value={price}
          onChange={(e) => {
            setPrice(e.target.value);
            if (priceIsValid(e.target.value)) onChange({ pricePerPersonNight: asNumber(e.target.value) });
          }}
          disabled={disabled}
          error={priceInvalid}
          helperText={priceInvalid ? PRICE_HINT : ' '}
          fullWidth
          slotProps={{ htmlInput: { inputMode: 'decimal' }, input: { endAdornment: <InputAdornment position="end">€</InputAdornment> } }}
        />
        <Tooltip title="Supprimer le couchage">
          <span>
            <IconButton aria-label="Supprimer le couchage" onClick={onRemove} disabled={disabled} color="error" sx={{ mt: { sm: 1 } }}>
              <DeleteIcon />
            </IconButton>
          </span>
        </Tooltip>
      </Box>
      <Typography variant="caption" role={refusal ? 'alert' : undefined} sx={{ color: refusal ? 'error.text' : 'text.secondary' }}>
        {refusal ? refusal.message : 'Une personne par lit · pas de bébé en appoint · pas de taxe de séjour'}
      </Typography>
    </Box>
  );
}
