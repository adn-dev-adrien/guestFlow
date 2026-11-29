// Shared by the plugin's components — the id the core keys the draft by, and the wording of the placement.
export const PLUGIN_ID = 'domain-privatization';

export const BANDS = [
  { key: 'adults', label: 'Adultes' },
  { key: 'children', label: 'Enfants' },
  { key: 'babies', label: 'Bébés' },
];

export const OCCUPIED_LABEL = 'Occupé';
export const BLOCKED_LABEL = 'Bloqué seulement';

// Steppers of one block (party bands, a property's bands, an extra bed's counts) share a row and wrap only when a 44 px stepper no longer fits.
export const STEPPER_ROW_SX = {
  display: 'grid',
  gridTemplateColumns: (theme) => `repeat(auto-fit, minmax(${theme.spacing(18)}, 1fr))`,
  gap: 1.5,
};

// The party's steppers and the placement status share a row only when the card is wide enough for both; otherwise the status goes under.
export const PARTY_AND_STATUS_SX = {
  display: 'grid',
  gridTemplateColumns: (theme) => `repeat(auto-fit, minmax(min(100%, ${theme.spacing(60)}), 1fr))`,
  columnGap: 3,
  rowGap: 3,
};
