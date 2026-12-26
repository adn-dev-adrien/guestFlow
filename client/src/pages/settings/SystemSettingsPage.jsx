/**
 * SystemSettingsPage — Paramètres → Système (specs/settings/settings-rationalization.md rule 2).
 *
 * The installed version and its updates, the translation catalogue — downloaded, filled in outside
 * GuestFlow and sent back (specs/site/translation-catalogue.md rule 20) — and the public URL of the
 * application, used in the emails, the Google return address and the Qonto notifications, so it
 * lives here rather than in the SMTP card (rule 16). It is typed, never guessed from a request host.
 */
import React from 'react';
import { useNavigate } from 'react-router';
import { Box, Button, Card, CardContent, Stack, Typography, TextField } from '@mui/material';
import useSettingsForm from '../../hooks/useSettingsForm';
import SettingsFormPage from '../../components/SettingsFormPage';
import SettingsSystemUpdateSection from '../../components/SettingsSystemUpdateSection';
import TranslationCatalogueCard from '../../components/TranslationCatalogueCard';

export default function SystemSettingsPage() {
  const navigate = useNavigate();
  const form = useSettingsForm({ groups: ['smtp'], navigate });
  const smtp = form.draft.smtp || {};
  const derivedUrl = (smtp.derived && smtp.derived.publicUrl) || '';

  return (
    <SettingsFormPage title="Système" form={form}>
      <Box sx={{ '&:not(:empty)': { mb: 3 } }}><SettingsSystemUpdateSection /></Box>
      <TranslationCatalogueCard />
      <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
        <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
          <Stack spacing={2}>
            <Typography variant="sectionHeader">Adresse de l'application</Typography>
            <TextField
              label="URL publique"
              value={smtp.publicUrl || ''}
              placeholder={derivedUrl || undefined}
              // The derived URL is the placeholder: it overprints a title resting inside the box.
              slotProps={derivedUrl ? { inputLabel: { shrink: true } } : undefined}
              onChange={(e) => form.setField('smtp', 'publicUrl', e.target.value)}
              disabled={form.loading || form.saving}
              error={Boolean(form.errors.publicUrl)}
              helperText={form.errors.publicUrl
                || (derivedUrl
                  ? `Par défaut : ${derivedUrl}.`
                  : 'Adresse de cet espace, utilisée dans les liens des e-mails (ex. https://guestflow.example.com).')}
              fullWidth
              size="small"
            />
          </Stack>
        </CardContent>
      </Card>
      {/* specs/plugins/plugins-phase-p-productisation.md rule 22 — the start assistant, reopened at will. */}
      <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
        <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
          <Box sx={{ display: 'flex', alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between', gap: 2, flexDirection: { xs: 'column', sm: 'row' } }}>
            <Box>
              <Typography variant="sectionHeader">Assistant de démarrage</Typography>
              <Typography variant="body2" color="text.secondary">Entreprise, premier logement et plugins, pas à pas.</Typography>
            </Box>
            <Button variant="outlined" onClick={() => navigate('/demarrage', { state: { reopen: true } })}>Ouvrir l'assistant</Button>
          </Box>
        </CardContent>
      </Card>
    </SettingsFormPage>
  );
}
