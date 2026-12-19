/**
 * SettingsArrivalSection — « Position sur la carte » card of Paramètres → Établissement
 * (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 7, specs/settings/settings-fewer-fields.md rule 6).
 *
 * The house's GPS position and, optionally, its Google place id: the calendar invitations, the Google review link and, when the
 * plugin « Application clients » is on, its route read them, so they stay here. The name of the route moved to that plugin's page.
 * The validation is the server's.
 *
 * Props:
 *   values:    { position, googlePlaceId }
 *   errors:    { companyPosition?, arrivalGooglePlaceId? }
 *   onChange:  (key, value) => void   — key is one of the `values` field names
 *   disabled:  boolean
 */
import React from 'react';
import { Card, CardContent, Stack, Typography } from '@mui/material';
import HelpedTextField from './HelpedTextField';

export default function SettingsArrivalSection({ values, errors = {}, onChange, disabled = false }) {
  const v = values || {};
  const set = (key) => (value) => onChange(key, value);
  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <div>
            <Typography variant="sectionHeader">Position sur la carte</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Sert à l’épingle des invitations de calendrier, au lien d’avis Google et à l’itinéraire de l’application.
            </Typography>
          </div>
          <HelpedTextField
            label="Position GPS"
            value={v.position || ''}
            onChange={set('position')}
            helperText="Latitude et longitude, ou un lien Google Maps."
            error={errors.companyPosition}
            disabled={disabled}
          />
          <HelpedTextField
            label="Identifiant Google (facultatif)"
            value={v.googlePlaceId || ''}
            onChange={set('googlePlaceId')}
            helperText="Commence par ChIJ."
            error={errors.arrivalGooglePlaceId}
            disabled={disabled}
          />
        </Stack>
      </CardContent>
    </Card>
  );
}
