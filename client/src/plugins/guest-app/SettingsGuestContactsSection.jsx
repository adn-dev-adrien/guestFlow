/**
 * SettingsGuestContactsSection — « Contacts des clients » card of the plugin page « Application clients »
 * (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 2).
 *
 * The list every place of the guest app shows (« Mon séjour », « Mon bain »), typed once here. Each row has a name, a role, a phone, a WhatsApp number and an e-mail.
 * The limits and the validation are the server's: this card only edits the list and shows its refusals under the field they name.
 *
 * Props:
 *   values:    { guestContacts: Array<{ name, role, phone, whatsapp, email }> }
 *   errors:    { 'guestContacts'?, 'guestContacts.<index>.<field>'? }
 *   onChange:  (key, value) => void
 *   disabled:  boolean
 */
import React from 'react';
import { Card, CardContent, Stack, Typography } from '@mui/material';
import RepeatedRowsField from '../../components/RepeatedRowsField';

const MAX_CONTACTS = 20;
const FIELDS = [
  { key: 'name', label: 'Nom', cols: 3, autoComplete: 'off' },
  { key: 'role', label: 'Rôle', cols: 3 },
  { key: 'phone', label: 'Téléphone', cols: 2, inputMode: 'tel' },
  { key: 'whatsapp', label: 'WhatsApp', cols: 2, inputMode: 'tel' },
  { key: 'email', label: 'E-mail', cols: 2, inputMode: 'email' },
];

export default function SettingsGuestContactsSection({ values, errors = {}, onChange, disabled = false }) {
  const rows = (values && values.guestContacts) || [];
  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <div>
            <Typography variant="sectionHeader">Contacts des clients</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Affichés dans Mon séjour et Mon bain.
            </Typography>
          </div>
          <RepeatedRowsField
            rows={rows}
            onChange={(next) => onChange('guestContacts', next)}
            fields={FIELDS}
            path="guestContacts"
            errors={errors}
            newRow={() => ({ name: '', role: '', phone: '', whatsapp: '', email: '' })}
            max={MAX_CONTACTS}
            addLabel="Ajouter un contact"
            removeLabel="Retirer ce contact"
            rowLabel={(row, index) => `Contact ${index + 1}${row.name ? ` : ${row.name}` : ''}`}
            emptyMessage="Aucun contact."
            disabled={disabled}
          />
        </Stack>
      </CardContent>
    </Card>
  );
}
