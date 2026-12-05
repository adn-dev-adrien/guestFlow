/**
 * SasStayAppStep — the arrival SAS's « Mon séjour » step (specs/guest-app/guest-app.md rules 1, 9bis a; specs/sas/arrival-sas-rework.md rules 1-2).
 *
 * While the guest app is active and the lodging is in it, this step takes the place of the « Portail » step:
 * the QR of the stay's own link (the app opens on the stay: gate, booklet, shop, bath) under one line saying what the app is for,
 * « Partager » for the other guests (the native share sheet, else « Copier le lien »), « Régénérer le lien »
 * (the old link and every session opened from it stop at once), and a discreet « QR du portail seul » that shows
 * today's gate step for a phone with weak coverage. The link and its QR come from the server; no validity line, no keypad fallback.
 *
 * `StayAppQr` is the body the fiche's QR dialog (`StayAppQrDialog`) reuses; `showOpen` adds « Ouvrir » (the stay's app in a
 * new tab), which only the fiche shows.
 *
 * Props:
 *   reservationId: number
 *   gateStep:      ReactNode  — the gate key's own step (gate-access), null when the stay has no key
 *
 * Contributed to the `sas.portal` slot with `leadsStep` (specs/plugins/plugins-phase-1-sdk.md rule 17).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Collapse, Stack, Typography } from '@mui/material';
import ShareIcon from '@mui/icons-material/Share';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import AutorenewIcon from '@mui/icons-material/Autorenew';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import { useAppDialogs } from '../sdk';
import guestAppApi from './guestAppApi';

export const STAY_APP_TEXT = {
  lead: 'Commander le petit déjeuner, les repas et les boissons, piloter le portail et la domotique.',
  share: 'Notre séjour au Domaine Solio : petit déjeuner, bain, portail…',
  regenerateTitle: 'Régénérer le lien ?',
  regenerateMessage: 'Le lien actuel cessera de fonctionner tout de suite, sur tous les téléphones qui l’ont ouvert. '
    + 'Il faudra donner le nouveau aux voyageurs.',
  error: 'Le lien « Mon séjour » est indisponible pour ce séjour.',
};

const canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

function ShareStayLink({ url }) {
  const [copied, setCopied] = useState(false);
  if (canShare()) {
    const share = async () => {
      try {
        await navigator.share({ title: 'Mon séjour', text: STAY_APP_TEXT.share, url });
      } catch {
        // A dismissed share sheet rejects with AbortError: nothing to say.
      }
    };
    return (
      <Button variant="contained" startIcon={<ShareIcon />} onClick={share} sx={{ minHeight: 44 }}>
        Partager
      </Button>
    );
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <Button variant="contained" startIcon={<ContentCopyIcon />} onClick={copy} sx={{ minHeight: 44 }}>
      {copied ? 'Lien copié' : 'Copier le lien'}
    </Button>
  );
}

export function StayAppQr({ reservationId, gateStep = null, showOpen = false }) {
  const { confirm } = useAppDialogs();
  const [link, setLink] = useState(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [gateOpen, setGateOpen] = useState(false);

  const load = useCallback(async (regenerate = false) => {
    if (!reservationId) return;
    setBusy(true);
    try {
      setLink(await (regenerate ? guestAppApi.regenerateStayLink(reservationId) : guestAppApi.getStayLink(reservationId)));
      setError(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }, [reservationId]);

  useEffect(() => { load(false); }, [load]);

  const regenerate = async () => {
    const ok = await confirm({
      title: STAY_APP_TEXT.regenerateTitle,
      message: STAY_APP_TEXT.regenerateMessage,
      confirmLabel: 'Régénérer',
    });
    if (ok) load(true);
  };

  if (!link && busy) {
    return (
      <Stack spacing={1} sx={{ alignItems: 'center', py: 4 }}>
        <Typography variant="body2" color="text.secondary">Lecture du lien Mon séjour…</Typography>
      </Stack>
    );
  }

  const gateFallback = gateStep ? (
    <Stack spacing={1} sx={{ alignItems: 'center', width: '100%' }}>
      <Button size="small" onClick={() => setGateOpen((open) => !open)} sx={{ minHeight: 44 }} aria-expanded={gateOpen}>
        {gateOpen ? 'Masquer le QR du portail' : 'QR du portail seul'}
      </Button>
      <Collapse in={gateOpen} sx={{ width: '100%' }} unmountOnExit>{gateStep}</Collapse>
    </Stack>
  ) : null;

  if (!link) {
    return (
      <Stack spacing={1.5} sx={{ alignItems: 'center', py: 1, textAlign: 'center' }}>
        <Alert severity="warning" sx={{ width: '100%', textAlign: 'left' }}>{STAY_APP_TEXT.error}</Alert>
        <Button variant="outlined" onClick={() => load(false)} disabled={busy} sx={{ minHeight: 44 }}>
          {busy ? 'Lecture…' : 'Réessayer'}
        </Button>
        {gateStep}
      </Stack>
    );
  }

  return (
    <Stack spacing={1.25} sx={{ alignItems: 'center', py: 1, textAlign: 'center' }}>
      <Typography variant="body1" sx={{ maxWidth: 360, textWrap: 'balance' }}>{STAY_APP_TEXT.lead}</Typography>
      <Box
        component="img"
        src={link.qrDataUri}
        alt="QR du lien Mon séjour"
        sx={{ width: 220, maxWidth: '100%', minWidth: 180, height: 'auto', display: 'block', bgcolor: '#fff', p: 1, borderRadius: 1 }}
      />
      {error ? <Alert severity="error" sx={{ width: '100%', textAlign: 'left' }}>Le lien n’a pas pu être régénéré. Réessayer.</Alert> : null}
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1}
        useFlexGap
        sx={{ width: { xs: '100%', sm: 'auto' }, flexWrap: 'wrap', justifyContent: 'center', '& .MuiButton-root': { whiteSpace: 'nowrap' } }}
      >
        <ShareStayLink url={link.url} />
        {showOpen ? (
          <Button
            variant="outlined"
            component="a"
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            startIcon={<OpenInNewIcon />}
            sx={{ minHeight: 44 }}
          >
            Ouvrir
          </Button>
        ) : null}
        <Button variant="outlined" startIcon={<AutorenewIcon />} onClick={regenerate} disabled={busy} sx={{ minHeight: 44 }}>
          Régénérer le lien
        </Button>
      </Stack>
      {gateFallback}
    </Stack>
  );
}

export default function SasStayAppStep({ reservationId, gateStep = null }) {
  return <StayAppQr reservationId={reservationId} gateStep={gateStep} />;
}
