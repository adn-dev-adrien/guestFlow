import React from 'react';
import { Box, Button, Stack, Typography } from '@mui/material';
import { QuantityField } from '../sdk';

/**
 * SasOfferRow — one article a SAS page offers to the guest: its name, what it costs, an « Ajouter » / « Retirer »
 * toggle and, once added, a − n + count with « Revenir à N » when the count left the default. Generic: any priced
 * upsell of a SAS page can use it. It computes nothing — every figure comes from the server's offer or preview.
 *
 * Props:
 *   - title: string                 — the article's name; also names the toggle and the stepper for assistive tech.
 *   - priceText: string             — what it costs, from the server (« 5,00 € l'unité », or the previewed line once added).
 *   - added: boolean                — the answer.
 *   - onToggle: () => void
 *   - count, min, max: number       — the count shown while added, and its bounds (the server's).
 *   - defaultCount?: number         — the server's default; with `onReset`, « Revenir à N » shows when `count` differs.
 *   - onCount?: (n: number) => void — omitted: the article has no count (no field)
 *   - onReset?: () => void
 *   - countLabel: string            — label of the count field (« Personnes », « Peignoirs »).
 *   - disabled?: boolean
 */
export default function SasOfferRow({
  title, priceText, added, onToggle, count, min = 1, max, defaultCount, onCount, onReset, countLabel, disabled = false,
}) {
  const changed = added && onReset && defaultCount != null && Number(count) !== Number(defaultCount);
  return (
    <Box
      role="group"
      aria-label={title}
      sx={{
        display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1.5,
        alignItems: { xs: 'stretch', sm: 'flex-start' }, justifyContent: 'space-between', py: 1.5,
      }}
    >
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{title}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: 'tabular-nums' }}>{priceText}</Typography>
        {changed && (
          <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="caption" color="text.secondary">{`Par défaut : ${defaultCount}.`}</Typography>
            <Button size="small" color="inherit" onClick={onReset} disabled={disabled}>{`Revenir à ${defaultCount}`}</Button>
          </Stack>
        )}
      </Box>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { xs: 'stretch', sm: 'flex-start' } }}>
        {added && onCount && (
          <QuantityField
            size="small"
            label={countLabel}
            min={min}
            max={max}
            value={count}
            onCommit={onCount}
            disabled={disabled}
            decrementLabel={`Moins de ${title.toLowerCase()}`}
            incrementLabel={`Plus de ${title.toLowerCase()}`}
            sx={{ width: { xs: '100%', sm: 180 } }}
          />
        )}
        <Button
          variant="outlined"
          color={added ? 'inherit' : 'primary'}
          aria-pressed={added}
          aria-label={`${added ? 'Retirer' : 'Ajouter'} : ${title}`}
          onClick={onToggle}
          disabled={disabled}
        >
          {added ? 'Retirer' : 'Ajouter'}
        </Button>
      </Stack>
    </Box>
  );
}
