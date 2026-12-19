/**
 * SettingsDirectPaymentSection — « Règlement des séjours directs » card of Paramètres → Établissement
 * (specs/payments/quote-full-or-installments.md rules 1-2).
 *
 * Two switches, each with the one-line consequence of its position:
 *   « Acompte »                                  — off: no stay, devis or website booking carries an acompte, the whole amount is one
 *                                                  paiement intégral; on: the logement's own switch and percentage apply.
 *   « Proposer le paiement en plusieurs fois sur les devis » — the devis offers a second way to pay, in installments (3 by default, a devis can switch it and change the count itself).
 * The rules (dates, amounts, what the switches do to the quotes) are the server's; this card only edits the two booleans.
 *
 * Props:
 *   values:   { depositEnabled, quoteInstallmentsEnabled }
 *   onChange: (key, value) => void
 *   depositRule: { on, off } | null — the server's line for each state of « Acompte » (derived, settings-fewer-fields rule 9)
 *   disabled: boolean
 */
import React from 'react';
import { Card, CardContent, Stack, Typography, FormControlLabel, Switch, Box } from '@mui/material';
import FieldNote from './FieldNote';

export default function SettingsDirectPaymentSection({ values, onChange, depositRule = null, disabled = false }) {
  const v = values || {};
  const depositOn = Boolean(v.depositEnabled);
  const installmentsOn = Boolean(v.quoteInstallmentsEnabled);
  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <Typography variant="sectionHeader">Règlement des séjours directs</Typography>

          <Box>
            <FormControlLabel
              control={(
                <Switch
                  checked={depositOn}
                  onChange={(e) => onChange('depositEnabled', e.target.checked)}
                  disabled={disabled}
                />
              )}
              label="Acompte"
              sx={{ minHeight: 44, m: 0 }}
            />
            <FieldNote flush>
              {depositRule ? depositRule[depositOn ? 'on' : 'off'] : null}
            </FieldNote>
          </Box>

          <Box>
            <FormControlLabel
              control={(
                <Switch
                  checked={installmentsOn}
                  onChange={(e) => onChange('quoteInstallmentsEnabled', e.target.checked)}
                  disabled={disabled}
                />
              )}
              label="Proposer le paiement en plusieurs fois sur les devis"
              sx={{ minHeight: 44, m: 0 }}
            />
            <FieldNote flush>
              {installmentsOn
                ? 'Le devis propose deux façons de régler : en une fois, ou en plusieurs fois (3 par défaut) quand l’arrivée est à 3 mois ou plus.'
                : 'Le devis ne propose que le paiement intégral.'}
            </FieldNote>
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}
