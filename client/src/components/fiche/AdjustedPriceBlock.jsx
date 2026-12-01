/**
 * AdjustedPriceBlock — the « Prix … brut » / « Prix … ajusté » pair of a booking fiche's Finance card: the price
 * the server computed beside the operator's adjusted price (arithmetic accepted), with its optional gap line and
 * extra fields. specs/resources/outside-booking-fiche-page.md rules 22, 29; reservation side:
 * specs/reservations/reservation-price-arithmetic.md.
 *
 * Renders figures and a field; computes nothing (the gap sentence arrives ready-made).
 *
 * Props:
 *   grossLabel          string   « Prix hébergement brut » / « Prix séance brut »
 *   grossValue          number | null   the server's price (null → « — »)
 *   grossCaption?       string   under the figure (default « Tarif calculé par le serveur »)
 *   adjustedLabel       string   « Prix hébergement ajusté » / « Prix séance ajusté »
 *   adjustedFieldLabel? string   label of the field (default « Prix ajusté »)
 *   adjustedValue       string | number   the typed adjusted price ('' = none)
 *   onCommitAdjusted    (value) => void   called with the evaluated value on commit
 *   deltaText?          string | null     « Réduction : 20,00 € » under the field, when an adjustment stands
 *   hideAdjusted?       boolean  show only the gross price (a platform stay)
 *   disabled?           boolean  the adjusted field is read-only
 *   formatAmount        (number) => string
 *   children?           ReactNode  more fields inside the adjusted card (the reservation's discount %)
 *   containerSx?        object   sx of the grid container
 */
import React from 'react';
import { Box, Card, CardContent, Grid, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArithmeticTextField from '../ArithmeticTextField';
import { AMOUNT_FIELD_SX } from '../../utils/amountFieldSx';

export default function AdjustedPriceBlock({
  grossLabel,
  grossValue,
  grossCaption = 'Tarif calculé par le serveur',
  adjustedLabel,
  adjustedFieldLabel = 'Prix ajusté',
  adjustedValue,
  onCommitAdjusted,
  deltaText = null,
  hideAdjusted = false,
  disabled = false,
  formatAmount,
  children = null,
  containerSx,
}) {
  const adjusted = adjustedValue !== '';
  return (
    <Grid container spacing={2} sx={{ ...containerSx, alignItems: 'stretch' }}>
      <Grid size={{ xs: 12, md: 6 }}>
        <Card variant="outlined" sx={{ height: '100%', bgcolor: 'grey.50', borderColor: 'divider' }}>
          <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
            <Typography variant="kpiLabel" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 0.4 }}>
              {grossLabel}
            </Typography>
            <Typography variant="kpiValue" sx={{ display: 'block', fontSize: '1.25rem', mt: 0.5 }}>
              {grossValue != null ? formatAmount(grossValue) : '—'}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {grossCaption}
            </Typography>
          </CardContent>
        </Card>
      </Grid>
      {!hideAdjusted && (
        <Grid size={{ xs: 12, md: 6 }}>
          <Card
            variant="outlined"
            sx={{
              height: '100%',
              borderColor: adjusted ? 'info.main' : 'divider',
              bgcolor: adjusted ? alpha('#2196f3', 0.08) : 'background.paper',
            }}
          >
            <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
              <Typography variant="caption" color="text.secondary" sx={{ textTransform: 'uppercase', letterSpacing: 0.4 }}>
                {adjustedLabel}
              </Typography>
              <ArithmeticTextField
                label={adjustedFieldLabel}
                value={adjustedValue}
                onCommit={onCommitAdjusted}
                disabled={disabled}
                fullWidth
                sx={{ mt: 1, ...AMOUNT_FIELD_SX }}
                size="small"
              />
              {deltaText && (
                <Box sx={{ mt: 1 }}>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                    {deltaText}
                  </Typography>
                </Box>
              )}
              {children}
            </CardContent>
          </Card>
        </Grid>
      )}
    </Grid>
  );
}
