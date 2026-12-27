/**
 * MollieJournalCard — « Journal Mollie » of the Plan comptable page
 * (specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 28-29): the journal code, the clearing account
 * (« compte d'attente » — the money Mollie still holds), the bank and fee accounts, and the switch that leaves the bank
 * lines out for an accountant who books the bank from the bank feed himself.
 *
 * Controlled: the page owns the draft, so these fields join its single « Enregistrer » and its unsaved-changes guard
 * (the plugin's generic settings, `GET/PUT /api/plugins/accounting-export/settings`, strings only — the switch is sent as '1' / '0').
 *
 *   form      { mollieJournalCode, mollieClearingAccount, mollieBankAccount, mollieFeeAccount, mollieExportBank }
 *   errors    the server's refusal per field
 *   onChange  (key, value) => void
 */
import React from 'react';
import { Box, Card, CardContent, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';

export const MOLLIE_FIELDS = [
  { key: 'mollieJournalCode', label: 'Code journal Mollie', helper: '1 à 4 majuscules ou chiffres.' },
  { key: 'mollieClearingAccount', label: 'Compte d’attente Mollie', helper: 'Ce que Mollie détient encore.' },
  { key: 'mollieBankAccount', label: 'Compte de banque', helper: 'Débité à chaque versement reçu.' },
  { key: 'mollieFeeAccount', label: 'Compte des frais Mollie', helper: 'Débité quand un règlement porte des frais.' },
];

export const mollieFormOf = (settings) => ({
  ...Object.fromEntries(MOLLIE_FIELDS.map((f) => [f.key, settings[f.key] || ''])),
  mollieExportBank: settings.mollieExportBank !== '0',
});

export const molliePayload = (form) => ({
  ...Object.fromEntries(MOLLIE_FIELDS.map((f) => [f.key, form[f.key]])),
  mollieExportBank: form.mollieExportBank ? '1' : '0',
});

export default function MollieJournalCard({ form, errors = {}, onChange }) {
  const set = (key) => (e) => onChange(key, key === 'mollieJournalCode' ? e.target.value.toUpperCase().trim() : e.target.value.replace(/\s+/g, ''));

  return (
    <Card variant="outlined" data-testid="mollie-journal-card">
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Typography variant="sectionHeader">Journal Mollie</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          Les paiements par carte passent par un compte d’attente : au paiement, le client est soldé ; à chaque versement de Mollie, la banque est débitée.
        </Typography>
        <Stack spacing={2}>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
            {MOLLIE_FIELDS.map((field) => (
              <TextField
                key={field.key}
                label={field.label}
                value={form[field.key]}
                onChange={set(field.key)}
                error={Boolean(errors[field.key])}
                helperText={errors[field.key] || field.helper}
                slotProps={{ htmlInput: { inputMode: field.key === 'mollieJournalCode' ? 'text' : 'numeric' } }}
              />
            ))}
          </Box>
          <Box>
            <FormControlLabel
              control={<Switch checked={form.mollieExportBank} onChange={(e) => onChange('mollieExportBank', e.target.checked)} />}
              label="Exporter les versements Mollie reçus"
            />
            <Typography variant="caption" color="text.secondary" component="div">
              Désactivé : seules les lignes du compte d’attente (paiements et frais) sont exportées, pour un cabinet qui passe la banque depuis le flux bancaire.
            </Typography>
          </Box>
        </Stack>
      </CardContent>
    </Card>
  );
}
