import React from 'react';
import { Box, Divider, Stack, Typography } from '@mui/material';
import CollapsibleSection from '../CollapsibleSection';
import OptionRow from './OptionRow';

/**
 * One option category on the reservation form (specs/options/option-categories.md §3 rules 8-11).
 *
 * The point of the component is the *pinned* slice: options that are enabled on this reservation,
 * or flagged `alwaysVisible` in the catalogue, render OUTSIDE the collapse. Folding a category can
 * never hide a line the guest is billed for, nor a service the operator is expected to offer on
 * every stay (« Petit déjeuner »). Only the untouched remainder folds away.
 *
 * On a stored reservation the card has one fold of its own (specs/reservations/reservation-fiche-declutter.md rule 3):
 * once unfolded, `flat` lists the whole category in the catalogue order, without a fold of its own, so that a row switched
 * on keeps its place and is never remounted.
 *
 * Props:
 *  - `category`     (string)  The label, as stored on the options.
 *  - `pinned`       (array)   Always visible, rendered first.
 *  - `foldable`     (array)   Behind the toggle.
 *  - `enabledCount` (number)  Header chip — counts what is actually SELECTED, so an always-visible
 *                             option the operator hasn't ticked doesn't inflate it.
 *  - `flat`         (array)   When given, the whole category in the catalogue order: title and rows, no fold.
 *
 * Membership and order come from the server (`utils/optionGrouping.js`); this component does no
 * filtering or sorting of its own.
 */
export default function OptionCategorySection({ category, pinned = [], foldable = [], enabledCount = 0, flat = null }) {
  const rows = (list) => (
    <Stack spacing={1.25}>
      {list.map((opt) => <OptionRow key={opt.id} opt={opt} />)}
    </Stack>
  );

  if (flat) {
    return (
      <Box>
        <Divider sx={{ mb: 1.5 }} />
        <Typography variant="subsectionHeader" component="h3" sx={{ display: 'block', mb: 1.25 }}>{category}</Typography>
        {rows(flat)}
      </Box>
    );
  }

  // Nothing left to reveal (every option is already pinned) → no affordance at all, rather than a
  // button that expands into an empty box.
  // One hidden line reads in the singular (« Voir l’option », not « Voir les 1 option » — fixed at the
  // 2026-10-27 spec review, specs/options/option-categories.md rule 10).
  let toggleLabel = null;
  if (foldable.length === 1) toggleLabel = pinned.length > 0 ? 'Voir l’autre' : 'Voir l’option';
  else if (foldable.length > 1) toggleLabel = `Voir les ${foldable.length} ${pinned.length > 0 ? 'autres' : 'options'}`;

  return (
    <CollapsibleSection
      title={category}
      count={enabledCount}
      toggleLabel={toggleLabel}
      pinned={pinned.length > 0 ? rows(pinned) : null}
    >
      {rows(foldable)}
    </CollapsibleSection>
  );
}
