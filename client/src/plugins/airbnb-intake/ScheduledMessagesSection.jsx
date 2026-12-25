/**
 * ScheduledMessagesSection — « Messages Airbnb » (specs/platforms/airbnb-scheduled-messages.md rules 5-10): for each property with an Airbnb
 * listing, one card per message (Confirmation, J-7, J-2, J+1) with the Airbnb schedule to pick, the text to paste, what was left out, and « Copier ».
 * The server writes the texts and says when one changed since it was copied; this renders them.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Card, CardContent, Stack, Typography } from '@mui/material';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { api, ErrorAlert, LoadingState, PageTabs, StatusCard, useToast } from '../sdk';

const BADGES = {
  never: { status: 'neutral', label: 'Jamais copié' },
  stale: { status: 'warning', label: 'À recopier dans Airbnb' },
  copied: { status: 'success', label: 'Copié' },
};

const MARKER = /(\[[^\]]+\])/;

/** The text as the operator will paste it: the markers stand out, a line meant for an e-mail is underlined. */
function TextBlock({ text, emailLines }) {
  return (
    <Box component="span" sx={{ display: 'block', whiteSpace: 'pre-wrap', wordBreak: 'break-word', fontFamily: 'inherit', width: '100%' }}>
      {text.split('\n').map((line, i) => (
        <Box
          key={i}
          component="span"
          sx={{ display: 'block', minHeight: '1.4em', ...(emailLines.includes(line) && { textDecoration: 'underline wavy', textDecorationColor: (t) => t.palette.warning.main }) }}
        >
          {line.split(MARKER).map((part, j) => (j % 2 === 1
            ? <Box key={j} component="mark" sx={{ bgcolor: 'action.selected', color: 'inherit', borderRadius: 0.5, px: 0.25 }}>{part}</Box>
            : part))}
        </Box>
      ))}
    </Box>
  );
}

function MessageCard({ propertyId, message, hasStayApp, onCopied }) {
  const [copied, setCopied] = useState(false);
  const { showError } = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.text);
      await api.markAirbnbMessageCopied(propertyId, message.key, message.textHash);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      onCopied();
    } catch (err) {
      setCopied(false);
      showError((err && err.message) || 'Copie impossible.');
    }
  };
  const title = `${message.title} · ${message.schedule}`;
  if (message.state === 'noHost') {
    return <StatusCard title={title} badge={{ status: 'warning', label: 'Adresse de l’appli non renseignée' }} items={[]} />;
  }
  if (message.state === 'noTemplate') {
    return <StatusCard title={title} badge={{ status: 'warning', label: 'Modèle d’e-mail introuvable' }} items={[]} />;
  }
  const items = [
    { label: 'Texte à coller', value: <TextBlock text={message.text} emailLines={message.emailLines} /> },
    ...(message.leftOut.length ? [{ label: 'Retiré', value: message.leftOut.join(', ') }] : []),
  ];
  const linkMissing = ['j7', 'j2'].includes(message.key) && !hasStayApp;
  return (
    <StatusCard
      title={title}
      badge={BADGES[message.state]}
      items={items}
      actions={(
        <Button variant="outlined" startIcon={<ContentCopyIcon />} onClick={copy} sx={{ minHeight: 44 }}>
          {copied ? 'Copié ✓' : 'Copier'}
        </Button>
      )}
      alert={message.emailLines.length
        ? { severity: 'warning', message: 'À adapter : on répond dans la conversation Airbnb (lignes soulignées).' }
        : (linkMissing ? { severity: 'info', message: 'Ce logement n’est pas dans l’application clients : le texte n’a pas de lien.' } : undefined)}
    />
  );
}

export default function ScheduledMessagesSection() {
  const [state, setState] = useState({ status: 'loading', data: null });
  const [tab, setTab] = useState(0);

  const load = useCallback(() => {
    api.getAirbnbScheduledMessages().then(
      (data) => setState({ status: 'ready', data }),
      () => setState({ status: 'error', data: null }),
    );
  }, []);
  useEffect(load, [load]);

  if (state.status === 'loading') return <LoadingState />;
  if (state.status === 'error') return <ErrorAlert message="Impossible de lire les messages Airbnb." onRetry={load} />;
  const { properties } = state.data;
  if (!properties.length) return null;
  const property = properties[Math.min(tab, properties.length - 1)];

  return (
    <Card variant="outlined" sx={{ bgcolor: 'background.paper', mb: 3 }}>
      <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
        <Stack spacing={2}>
          <Typography variant="h6" sx={{ fontWeight: 700 }}>Messages Airbnb</Typography>
          <Typography variant="body2" color="text.secondary">
            Airbnb envoie seul ces messages à chaque voyageur, depuis Messages → Paramètres de messagerie → « Gérer mes réponses rapides ».
            Collez chaque texte une fois, choisissez l’horaire indiqué et la sélection d’annonces. Insérez chaque [repère] avec « Ajoutez des informations » dans Airbnb
            (un repère tapé à la main reste du texte simple) et gardez le lien sur une seule ligne.
          </Typography>
          {properties.length > 1 && (
            <PageTabs
              variant="card"
              ariaLabel="Logements"
              value={Math.min(tab, properties.length - 1)}
              onChange={setTab}
              items={properties.map((p, i) => ({ value: i, label: p.name }))}
            />
          )}
          {!property.hostSet && <Alert severity="warning">Adresse de l’appli non renseignée : les textes s’affichent une fois l’adresse de l’application clients saisie.</Alert>}
          <Stack spacing={2}>
            {property.messages.map((message) => (
              <MessageCard key={`${property.propertyId}-${message.key}`} propertyId={property.propertyId} message={message} hasStayApp={property.hasStayApp} onCopied={load} />
            ))}
          </Stack>
        </Stack>
      </CardContent>
    </Card>
  );
}
