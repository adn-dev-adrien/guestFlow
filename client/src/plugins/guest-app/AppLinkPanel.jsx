/**
 * AppLinkPanel — the one block that hands a guest the link of their app, for a stay (« Mon séjour ») and an outside bath session
 * (« Mon bain ») alike (specs/guest-app/guest-app-link-email.md rules 3-6): a line saying what the app is for, the QR, then the same
 * buttons everywhere — « Partager » (the native share sheet, else « Copier le lien »), « Ouvrir » (the app in a new tab),
 * « Régénérer le lien » (confirmed first: the old link and every session opened from it stop at once) and « Envoyer par e-mail »
 * (confirmed first, naming the address; disabled but focusable with its reason when the client has no address).
 * The server reads, regenerates and sends; the panel prints what it answers and never judges a link or an address.
 *
 * Props:
 *   source:      the adapter of what the panel serves, stable between renders (`stayLinkSource`, `bathLinkSource`):
 *                  load() → Promise<link>, regenerate() → Promise<link>, send() → Promise<{ email }>,
 *                  lead, shareTitle, qrAlt, loadingText, regenerateMessage: strings,
 *                  errorText(error) → the sentence shown while the link cannot be read
 *                a link is `{ url, qrDataUri, email, shareText }` — the « Partager » text is the server's (it names the establishment)
 *   initialLink: a link the caller already read (skips the first load)
 * A new `source` starts over (the old link is dropped while the new one loads) and an answer that arrives after a change of source, or after a newer read, is ignored; hosts also pass `key={id}`.
 *   fallback:    ({ unavailable }) => ReactNode — what the host keeps under the block (the arrival SAS's « QR du portail seul »)
 */
import React, {
  useCallback, useEffect, useId, useRef, useState,
} from 'react';
import {
  Alert, Box, Button, CircularProgress, Stack, Typography,
} from '@mui/material';
import ShareIcon from '@mui/icons-material/Share';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import AutorenewIcon from '@mui/icons-material/Autorenew';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import MailOutlineIcon from '@mui/icons-material/MailOutlined';
import { useAppDialogs } from '../sdk';

export const APP_LINK_TEXT = {
  regenerateTitle: 'Régénérer le lien ?',
  sendTitle: 'Envoyer le lien ?',
  sendMessage: (email) => `Le lien de l’application part à ${email}.`,
  sendLabel: 'Envoyer par e-mail',
  sent: (email) => `Lien envoyé à ${email}.`,
  noEmail: 'Ce client n’a pas d’adresse e-mail.',
  sendFailed: 'Le lien n’a pas pu être envoyé.',
  regenerateFailed: 'Le lien n’a pas pu être régénéré. Réessayer.',
};

const canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

function ShareLink({ url, title, text }) {
  const [copied, setCopied] = useState(false);
  if (canShare()) {
    const share = async () => {
      try {
        await navigator.share({ title, text, url });
      } catch {
        // A dismissed share sheet rejects with AbortError: nothing to say.
      }
    };
    return <Button variant="contained" startIcon={<ShareIcon />} onClick={share} sx={{ minHeight: 44 }}>Partager</Button>;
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
  return <Button variant="contained" startIcon={<ContentCopyIcon />} onClick={copy} sx={{ minHeight: 44 }}>{copied ? 'Lien copié' : 'Copier le lien'}</Button>;
}

function SendLinkButton({ email, send, resetKey }) {
  const { confirm } = useAppDialogs();
  const reasonId = useId();
  const [state, setState] = useState({ busy: false, sentTo: null, error: null });
  useEffect(() => { setState({ busy: false, sentTo: null, error: null }); }, [resetKey]);

  const click = async () => {
    if (!email || state.busy) return;
    const ok = await confirm({
      title: APP_LINK_TEXT.sendTitle,
      message: APP_LINK_TEXT.sendMessage(email),
      confirmLabel: 'Envoyer',
      confirmColor: 'primary',
    });
    if (!ok) return;
    setState({ busy: true, sentTo: null, error: null });
    try {
      const out = await send();
      setState({ busy: false, sentTo: out && out.email ? out.email : email, error: null });
    } catch (err) {
      setState({ busy: false, sentTo: null, error: err.message || APP_LINK_TEXT.sendFailed });
    }
  };

  return (
    <Stack spacing={1} sx={{ width: { xs: '100%', sm: 'auto' }, alignItems: 'center' }}>
      <Button
        variant="outlined"
        startIcon={state.busy ? <CircularProgress size={18} color="inherit" /> : <MailOutlineIcon />}
        onClick={click}
        aria-disabled={!email || state.busy}
        aria-describedby={email ? undefined : reasonId}
        sx={{
          minHeight: 44, width: { xs: '100%', sm: 'auto' }, ...(!email || state.busy ? { opacity: 0.6, cursor: 'default' } : {}),
        }}
      >
        {APP_LINK_TEXT.sendLabel}
      </Button>
      {email ? null : <Typography id={reasonId} variant="caption" color="text.secondary">{APP_LINK_TEXT.noEmail}</Typography>}
      {state.sentTo ? <Alert severity="success" sx={{ width: '100%', textAlign: 'left' }}>{APP_LINK_TEXT.sent(state.sentTo)}</Alert> : null}
      {state.error ? <Alert severity="warning" sx={{ width: '100%', textAlign: 'left' }}>{state.error}</Alert> : null}
    </Stack>
  );
}

export default function AppLinkPanel({ source, initialLink = null, fallback = null }) {
  const { confirm } = useAppDialogs();
  const [link, setLink] = useState(initialLink);
  const [error, setError] = useState(null);
  const [regenerateError, setRegenerateError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const latest = useRef(0);
  const run = useCallback(async (regenerate) => {
    latest.current += 1;
    const mine = latest.current;
    setBusy(true);
    try {
      const next = await (regenerate ? source.regenerate() : source.load());
      if (mine !== latest.current) return;
      setLink(next);
      setError(null);
      setRegenerateError(false);
      setVersion((n) => n + 1);
    } catch (err) {
      if (mine !== latest.current) return;
      if (regenerate) setRegenerateError(true);
      else { setLink(null); setError(err); }
    } finally {
      if (mine === latest.current) setBusy(false);
    }
  }, [source]);

  useEffect(() => {
    setLink(initialLink);
    setError(null);
    setRegenerateError(false);
    setVersion((n) => n + 1);
    if (!initialLink) run(false);
    return () => { latest.current += 1; };
  }, [run]); // eslint-disable-line react-hooks/exhaustive-deps

  const regenerate = async () => {
    const ok = await confirm({ title: APP_LINK_TEXT.regenerateTitle, message: source.regenerateMessage, confirmLabel: 'Régénérer' });
    if (ok) run(true);
  };

  if (!link && !error) {
    return (
      <Stack spacing={1} sx={{ alignItems: 'center', py: 4 }}>
        <Typography variant="body2" color="text.secondary">{source.loadingText}</Typography>
      </Stack>
    );
  }

  if (!link) {
    return (
      <Stack spacing={1.5} sx={{ alignItems: 'center', py: 1, textAlign: 'center' }}>
        <Alert severity="warning" sx={{ width: '100%', textAlign: 'left' }}>{source.errorText(error)}</Alert>
        <Button variant="outlined" onClick={() => run(false)} disabled={busy} sx={{ minHeight: 44 }}>{busy ? 'Lecture…' : 'Réessayer'}</Button>
        {fallback ? fallback({ unavailable: true }) : null}
      </Stack>
    );
  }

  return (
    <Stack spacing={1.25} sx={{ alignItems: 'center', py: 1, textAlign: 'center' }}>
      <Typography variant="body1" sx={{ maxWidth: 360, textWrap: 'balance' }}>{source.lead}</Typography>
      <Box
        component="img"
        src={link.qrDataUri}
        alt={source.qrAlt}
        sx={{ width: 220, maxWidth: '100%', minWidth: 180, height: 'auto', display: 'block', bgcolor: '#fff', p: 1, borderRadius: 1 }}
      />
      {regenerateError ? <Alert severity="error" sx={{ width: '100%', textAlign: 'left' }}>{APP_LINK_TEXT.regenerateFailed}</Alert> : null}
      <Stack
        direction={{ xs: 'column', sm: 'row' }}
        spacing={1}
        useFlexGap
        sx={{ width: { xs: '100%', sm: 'auto' }, flexWrap: 'wrap', justifyContent: 'center', '& .MuiButton-root': { whiteSpace: 'nowrap' } }}
      >
        <ShareLink url={link.url} title={source.shareTitle} text={link.shareText} />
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
        <Button variant="outlined" startIcon={<AutorenewIcon />} onClick={regenerate} disabled={busy} sx={{ minHeight: 44 }}>
          Régénérer le lien
        </Button>
      </Stack>
      <SendLinkButton email={link.email || null} send={source.send} resetKey={version} />
      {fallback ? fallback({ unavailable: false }) : null}
    </Stack>
  );
}
