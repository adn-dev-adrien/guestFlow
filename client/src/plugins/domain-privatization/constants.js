// Shared by the plugin's components — the id the core keys the draft by, and the wording of the placement.
export const PLUGIN_ID = 'domain-privatization';

export const BANDS = [
  { key: 'adults', label: 'Adultes' },
  { key: 'children', label: 'Enfants' },
  { key: 'babies', label: 'Bébés' },
];

// The three counters of a property's tile sit on one row, compact: the steppers' own 44 px buttons stay, the field between them gives way.
export const TILE_STEPPER_ROW_SX = {
  display: 'grid',
  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
  gap: 0.5,
  '& .MuiInputAdornment-root': { mx: -0.25 },
  '& .MuiInputBase-input': { px: 0, minWidth: 0 },
};

export const OCCUPIED_LABEL = 'Occupé';
export const BLOCKED_LABEL = 'Bloqué seulement';

// Steppers of one block (party bands, a property's bands, an extra bed's counts) share a row and wrap only when a 44 px stepper no longer fits.
export const STEPPER_ROW_SX = {
  display: 'grid',
  gridTemplateColumns: (theme) => `repeat(auto-fit, minmax(${theme.spacing(18)}, 1fr))`,
  gap: 1.5,
};
