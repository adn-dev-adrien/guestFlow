/**
 * EmailLogViewDialog — read-only preview of a historical email log row.
 * See specs/emails/email-automation.md §6.5. The body opens as the guest read it (HTML rebuilt by the server from
 * the stored text, shown sandboxed); « Texte brut » shows the stored text itself, which is also the fallback.
 */

import React, { useEffect, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Box,
  Typography, Stack, Chip, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import { emailsApi } from '../services/emailsApi';
import SandboxedHtmlFrame from './SandboxedHtmlFrame';
import SegmentedSelect from './SegmentedSelect';

const VIEWS = [{ value: 'html', label: 'Mis en forme' }, { value: 'text', label: 'Texte brut' }];

function statusLabel(status) {
  if (status === 'sent') return { label: 'Envoyé', color: 'success' };
  if (status === 'failed') return { label: 'Échec', color: 'error' };
  if (status === 'acknowledged-skip') return { label: 'Ignoré', color: 'default' };
  return { label: status || '—', color: 'default' };
}

export default function EmailLogViewDialog({ open, row, onClose }) {
  const theme = useTheme();
  // Full screen on a phone (CLAUDE.md §7 dialog rule; specs/tech/inte-performance.md rule 24).
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'));
  const [view, setView] = useState('html');
  const [html, setHtml] = useState(null);
  const rowId = row ? row.id : null;

  useEffect(() => {
    setHtml(null);
    setView('html');
    if (!open || rowId == null) return undefined;
    let alive = true;
    Promise.resolve()
      .then(() => emailsApi.getHistoryEmailHtml(rowId))
      .then((data) => { if (alive && data && typeof data.html === 'string') setHtml(data.html); })
      .catch(() => {});
    return () => { alive = false; };
  }, [open, rowId]);

  if (!row) return null;
  const showHtml = view === 'html' && html !== null;
  const status = statusLabel(row.status);
  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth fullScreen={fullScreen}>
      <DialogTitle>Aperçu de l'e-mail</DialogTitle>
      <DialogContent dividers>
        <Stack spacing={2}>
          <Stack direction="row" spacing={2} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Chip label={status.label} color={status.color} size="small" variant="outlined" />
            <Typography variant="body2" color="text.secondary">
              {row.templateName || '(modèle supprimé)'}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              → {row.recipientEmail || '—'}
            </Typography>
          </Stack>

          {row.status === 'failed' && (row.errorLabel || row.errorMessage) ? (
            <Box sx={{ p: 1.5, bgcolor: 'error.soft', border: '1px solid', borderColor: 'error.light', borderRadius: 1 }}>
              <Typography variant="body2" color="error.main" sx={{ fontWeight: 600 }}>
                {/* The server words the failure in French (specs/emails/email-automation.md rule 15). */}
                Erreur : {row.errorLabel || row.errorMessage}
              </Typography>
            </Box>
          ) : null}

          <Box>
            <Typography variant="caption" color="text.secondary">Sujet</Typography>
            <Typography variant="body1" sx={{ fontWeight: 600 }}>{row.renderedSubject}</Typography>
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', rowGap: 1, mb: 0.5 }}>
              <Typography variant="caption" color="text.secondary">Corps</Typography>
              {html !== null ? <SegmentedSelect label="Affichage de l’e-mail" options={VIEWS} value={view} onChange={setView} /> : null}
            </Stack>
            {showHtml ? (
              <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, overflow: 'hidden', display: 'flex' }}>
                <SandboxedHtmlFrame html={html} title={`E-mail : ${row.renderedSubject || ''}`} minHeight={{ xs: '65vh', sm: 520 }} />
              </Box>
            ) : (
              <Box
                component="pre"
                sx={{
                  whiteSpace: 'pre-wrap',
                  fontFamily: 'inherit',
                  bgcolor: 'grey.50',
                  p: 2,
                  borderRadius: 1,
                  border: '1px solid',
                  borderColor: 'divider',
                  m: 0,
                }}
              >
                {row.renderedBody}
              </Box>
            )}
          </Box>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Fermer</Button>
      </DialogActions>
    </Dialog>
  );
}
