/**
 * SettingsArrivalSection — « Venir au domaine » card of Paramètres → Établissement
 * (specs/guest-app/guest-app-establishment-contacts-and-directions.md rule 7).
 *
 * The destination the guest app opens in the guests' navigation app: its name, its GPS position (the house's, which also pins the calendar invitations) and,
 * optionally, its Google place id. Without a name and a position the app proposes no route. The validation is the server's.
 *
 * Props:
 *   values:    { arrivalName, position, googlePlaceId }
 *   errors:    { arrivalName?, companyPosition?, arrivalGooglePlaceId? }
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
            <Typography variant="sectionHeader">Venir au domaine</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              L’itinéraire proposé aux clients dans l’application.
            </Typography>
          </div>
          <HelpedTextField
            label="Nom dans la navigation"
            value={v.arrivalName || ''}
            onChange={set('arrivalName')}
            helperText="Tel qu’il apparaît dans Google Maps."
            error={errors.arrivalName}
            disabled={disabled}
          />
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
