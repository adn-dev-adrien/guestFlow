/**
 * SettingsSection — the « Saisie Booking » card of the plugin's page (specs/platforms/booking-extranet-intake.md §4.3):
 * the userscript block (the SDK's `UserscriptSettings`, « Créer le secret » until one exists) and the last intakes. Every control acts at once
 * (the contribution says « Appliqué immédiatement »). The establishment number of each property is typed in the property sheet (specs/plugins/plugins-list-detail.md rule 16). The feeds that carry
 * Booking stays are read from the calendars themselves (specs/platforms/booking-extranet-intake.md rule 21, amended 2026-10-18).
 */
import React, { forwardRef, useCallback, useEffect, useState } from 'react';
import { Box, Card, CardContent, Stack, Typography } from '@mui/material';
import { api, displayDate, useAppDialogs, UserscriptSettings } from '../sdk';

const PLUGIN = 'booking-intake';
const SCRIPT_URL = '/api/booking-intake/userscript.user.js';

const STATUS_LABELS = {
  applied: 'rempli',
  same: 'déjà à jour',
  proposed: 'proposition',
  refused: 'refusé',
  ignored: 'ignoré',
};

// A card with no draft takes no ref: forwardRef only keeps the ref the page hands every contribution from warning.
const SettingsSection = forwardRef(function SettingsSection() {
  const { confirm } = useAppDialogs();
  const [keySet, setKeySet] = useState(null);
  const [log, setLog] = useState([]);

  const loadLog = useCallback(() => {
    api.getBookingIntakeLog(10).then((r) => setLog(Array.isArray(r) ? r : [])).catch(() => setLog([]));
  }, []);

  useEffect(() => {
    api.getPluginSettings(PLUGIN).then((s) => setKeySet(Boolean(s.keySet))).catch(() => {});
    loadLog();
  }, [loadLog]);

  if (keySet === null) return null;

  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <UserscriptSettings
            intro="Un script installé dans le navigateur envoie à GuestFlow la réservation ouverte dans l’extranet Booking, et la fiche iCal correspondante est remplie. GuestFlow ne connaît aucun identifiant Booking."
            scriptUrl={SCRIPT_URL}
            initialKeySet={keySet}
            api={{ createSecret: api.createBookingIntakeSecret, regenerateSecret: api.regenerateBookingIntakeSecret }}
            confirm={confirm}
          />

          {log.length > 0 && (
            <Box>
              <Typography variant="subsectionHeader" component="h3" sx={{ mb: 0.5 }}>Dernières pages reçues</Typography>
              <Stack spacing={0.25}>
                {log.map((row) => (
                  <Typography key={row.id} variant="body2" color="text.secondary">
                    {displayDate(String(row.createdAt).slice(0, 10))} · {row.resId} · {STATUS_LABELS[row.status] || row.status}
                    {row.status === 'refused' && row.error ? ` (${row.error})` : ''}
                  </Typography>
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      </CardContent>
    </Card>
  );
});

export default SettingsSection;
