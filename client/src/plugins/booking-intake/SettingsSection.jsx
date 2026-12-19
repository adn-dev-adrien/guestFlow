/**
 * SettingsSection — the « Saisie Booking » card of the plugin's page (specs/platforms/booking-extranet-intake.md §4.3):
 * « Créer le secret » until one exists, then the install link of the userscript and the secret regeneration, and the
 * last intakes. Every control acts at once (the contribution says « Appliqué immédiatement »). The establishment number of
 * each property is typed in the property sheet (specs/plugins/plugins-list-detail.md rule 16). The feeds that carry
 * Booking stays are read from the calendars themselves (specs/platforms/booking-extranet-intake.md rule 21, amended 2026-10-18).
 */
import React, { forwardRef, useCallback, useEffect, useState } from 'react';
import { Box, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import { api, displayDate, useAppDialogs } from '../sdk';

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
  const [status, setStatus] = useState('');

  const loadLog = useCallback(() => {
    api.getBookingIntakeLog(10).then((r) => setLog(Array.isArray(r) ? r : [])).catch(() => setLog([]));
  }, []);

  useEffect(() => {
    api.getPluginSettings(PLUGIN).then((s) => setKeySet(Boolean(s.keySet))).catch(() => {});
    loadLog();
  }, [loadLog]);

  if (keySet === null) return null;

  // The secret exists only once asked for (specs/platforms/booking-extranet-intake.md rule 25).
  const createSecret = async () => {
    try {
      await api.createBookingIntakeSecret();
      setKeySet(true);
      setStatus('Secret créé. Installer le script.');
    } catch (err) {
      setStatus(err.message || 'Échec');
    }
  };

  const regenerate = async () => {
    const ok = await confirm({
      title: 'Régénérer le secret',
      message: 'Les scripts déjà installés cesseront de fonctionner : il faudra réinstaller le nouveau.',
      confirmLabel: 'Régénérer',
      confirmColor: 'primary',
    });
    if (!ok) return;
    try {
      await api.regenerateBookingIntakeSecret();
      setStatus('Secret régénéré. Réinstaller le script.');
    } catch (err) {
      setStatus(err.message || 'Échec');
    }
  };

  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <Box>
            <Typography variant="subsectionHeader" component="h3">Script du navigateur</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              Un script installé dans le navigateur envoie à GuestFlow la réservation ouverte dans l’extranet Booking,
              et la fiche iCal correspondante est remplie. GuestFlow ne connaît aucun identifiant Booking.
            </Typography>
          </Box>

          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ alignItems: { sm: 'center' } }}>
            {keySet ? (
              <>
                <Button variant="contained" component="a" href={SCRIPT_URL} target="_blank" rel="noopener noreferrer" sx={{ minHeight: 44 }}>
                  Installer le script
                </Button>
                <Button variant="outlined" onClick={regenerate} sx={{ minHeight: 44 }}>
                  Régénérer le secret
                </Button>
              </>
            ) : (
              <Button variant="contained" onClick={createSecret} sx={{ minHeight: 44 }}>
                Créer le secret
              </Button>
            )}
            <Typography variant="body2" color="text.secondary" sx={{ flex: 1 }}>
              {status || 'Nécessite Tampermonkey, Violentmonkey ou Userscripts (Safari).'}
            </Typography>
          </Stack>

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
