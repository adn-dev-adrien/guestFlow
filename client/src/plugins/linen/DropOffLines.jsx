/**
 * DropOffLines — the items going to the laundry, one line per linen type (specs/linen/laundry-inline-quantities.md
 * rules 1-3, 6).
 *
 * Reading shows the types that are not at 0; editing shows every type of `types`, each as `− n +`, with the
 * computed quantity and « Revenir au calcul » on a line the operator changed. The figures are the server's: this
 * component only draws them and reports what is typed.
 *
 * Props:
 *   counts   — the drop-off block `{ singleBeds, doubleBeds, … }` as shown (the server's, or the one being saved).
 *   computed — the same block without the card's own manual line (« prévu »).
 *   manual   — the card's own signed manual line; a type is « changed » when its entry is not 0.
 *   types    — the linen types the card lists (the server's `editableTypes`).
 *   editing  — boolean.
 *   onChange — `(type, number | null) => void`; `null` goes back to the computed quantity.
 */
import React, { useRef } from 'react';
import { Box, Button, Typography } from '@mui/material';
import { QuantityField } from '../sdk';

const FAMILIES = [
  { title: 'Draps', types: [['doubleBeds', 'Double'], ['singleBeds', 'Simple'], ['babyBeds', 'Bébé']] },
  { title: 'Serviettes et peignoirs', types: [['largeTowels', 'Grande'], ['mediumTowels', 'Moyenne'], ['smallTowels', 'Petite'], ['bathMats', 'Tapis'], ['bathrobes', 'Peignoir']] },
];
const MAX_COUNT = 999;

function ReadingRow({ label, value }) {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, maxWidth: 340 }}>
      <Typography variant="body2">{label}</Typography>
      <Typography variant="body2" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
    </Box>
  );
}

function EditingRow({ type, label, value, computed, changed, onChange }) {
  const row = useRef(null);
  const revert = () => {
    onChange(type, null);
    // The button leaves with the change: keep the keyboard on this line, without opening the phone's keyboard.
    row.current?.focus();
  };
  return (
    <Box ref={row} tabIndex={-1} role="group" aria-label={label} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, minHeight: 52 }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography variant="body2">{label}</Typography>
        {changed && (
          <Typography variant="caption" color="text.secondary" component="div">
            {`prévu : ${computed}`}
            <Button size="small" variant="text" sx={{ ml: 0.5, minHeight: 44 }} aria-label={`${label} : revenir au calcul`} onClick={revert}>
              Revenir au calcul
            </Button>
          </Typography>
        )}
      </Box>
      <QuantityField
        size="small"
        value={value}
        min={0}
        max={MAX_COUNT}
        commitUntouched={false}
        decrementLabel={`Diminuer ${label.toLowerCase()}`}
        incrementLabel={`Augmenter ${label.toLowerCase()}`}
        onCommit={(n) => { if (Number.isInteger(n)) onChange(type, n); }}
        slotProps={{ htmlInput: { 'aria-label': label, inputMode: 'numeric' } }}
        sx={{ width: 176, flex: 'none', '& input': { px: 0, fontWeight: 600 } }}
      />
    </Box>
  );
}

export default function DropOffLines({ counts, computed, manual, types, editing, onChange }) {
  const listed = (type) => types.includes(type);
  const families = FAMILIES
    .map((family) => ({
      ...family,
      lines: family.types.filter(([type]) => listed(type) && (editing || Number(counts?.[type]) > 0)),
    }))
    .filter((family) => family.lines.length > 0);
  if (families.length === 0) {
    return <Typography variant="body2" sx={{ fontWeight: 600, mt: 0.25 }}>—</Typography>;
  }
  return (
    <Box
      sx={{
        display: 'grid',
        gap: 1.5,
        '@container (min-width: 540px)': editing ? { gridTemplateColumns: '1fr 1fr', columnGap: 4 } : {},
      }}
    >
      {families.map((family) => (
        <Box key={family.title}>
          <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600 }}>{family.title}</Typography>
          {family.lines.map(([type, label]) => (editing ? (
            <EditingRow
              key={type}
              type={type}
              label={label}
              value={Number(counts?.[type]) || 0}
              computed={Number(computed?.[type]) || 0}
              changed={Number(manual?.[type]) !== 0 && manual?.[type] != null}
              onChange={onChange}
            />
          ) : (
            <ReadingRow key={type} label={label} value={Number(counts[type])} />
          )))}
        </Box>
      ))}
    </Box>
  );
}
