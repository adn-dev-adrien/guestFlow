/**
 * SettingsNotificationsSection — "Notifications de réservation" card.
 *
 * Master switch + recipient address for the booking notification emails
 * (specs/site/site-booking-notifications.md §6). When ON (default), GuestFlow emails the operator on a
 * new website devis and on a new iCal reservation. The recipient is DERIVED from the sending address
 * unless overridden (specs/settings/settings-rationalization.md rule 12).
 *
 * Persisted in app_settings.notificationsEnabled (0/1) + notificationRecipientEmail.
 * Mirrors the visual shape of the other Settings sections (Card → Stack → h6 → caption).
 *
 * Props:
 *   values:   { enabled, icalReservationEnabled, recipientEmail ('' = derived), derivedRecipient }
 *   errors:   { notificationRecipientEmail?: string }
 *   onChange: (key, value) => void
 *   disabled: boolean
 *   websiteOn: boolean — the website plugin is live, so its requests are notified too
 */
import React from 'react';
import {
  Card, CardContent, Stack, Typography, FormControlLabel, Switch, Box,
} from '@mui/material';
import DerivedValueField from './DerivedValueField';

export default function SettingsNotificationsSection({
  values = { enabled: true, icalReservationEnabled: true, recipientEmail: '' },
  errors = {},
  onChange,
  disabled = false,
  websiteOn = false,
}) {
  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <Box>
            <Typography variant="sectionHeader">
              Mes notifications
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Un e-mail à chaque nouvelle réservation{websiteOn ? ' ou demande depuis le site' : ''}.
            </Typography>
          </Box>

          <FormControlLabel
            control={
              <Switch
                checked={Boolean(values.enabled)}
                onChange={(e) => onChange('enabled', e.target.checked)}
                disabled={disabled}
              />
            }
            label="Activer les notifications par e-mail"
            sx={{ alignSelf: 'flex-start' }}
          />

          <FormControlLabel
            control={
              <Switch
                checked={Boolean(values.icalReservationEnabled)}
                onChange={(e) => onChange('icalReservationEnabled', e.target.checked)}
                disabled={disabled || !values.enabled}
              />
            }
            label="E-mail à chaque nouvelle réservation plateforme (iCal)"
            sx={{ alignSelf: 'flex-start' }}
          />

          {values.enabled ? (
            <DerivedValueField
              label="Reçues sur"
              type="email"
              value={values.recipientEmail || ''}
              derivedValue={values.derivedRecipient}
              derivedFrom="l'adresse d'envoi"
              overrideLabel="Autre adresse"
              onChange={(val) => onChange('recipientEmail', val)}
              error={errors.notificationRecipientEmail}
              disabled={disabled}
            />
          ) : null}
        </Stack>
      </CardContent>
    </Card>
  );
}
