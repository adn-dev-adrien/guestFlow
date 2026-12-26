/**
 * EvChargingPage — « Prise VE », who the garage socket bills (specs/guest-app/guest-app-ev-charging.md rules 4, 13c).
 *
 * The page renders what `GET /api/guest-app/ev-charging` says: the current payer with its kWh and amount, one row per possible payer
 * (« Votre véhicule », then each stay in residence), and — when a plug-in session was seen — « Ce n'est pas X », which moves the whole
 * session. A silent house replaces the choices with the server's refusal. Every figure and sentence comes from the server.
 */
import React, {
  useCallback, useEffect, useRef, useState,
} from 'react';
import {
  Alert, Box, Button, Card, CardContent, Stack, Typography,
} from '@mui/material';
import SyncIcon from '@mui/icons-material/Sync';
import EvStationOutlinedIcon from '@mui/icons-material/EvStationOutlined';
import {
  PageActionBar, EmptyState, ErrorAlert, LoadingState, useToast,
} from '../sdk';
import guestAppApi from './guestAppApi';

const POLL_MS = 30 * 1000;
const figure = { fontVariantNumeric: 'tabular-nums' };
const NOBODY = 'Aucun séjour en cours : la prise ne peut être facturée à personne.';

const stayText = (c) => `${c.guestName} · ${c.lodgingName}`;

function PayerCard({ view }) {
  const { payer, socket, ownerLabel } = view;
  return (
    <Card variant="outlined">
      <CardContent sx={{ display: 'grid', gap: 0.5 }}>
        <Typography variant="overline" color="text.secondary">Facturée à</Typography>
        <Typography variant="sectionHeader" component="p" sx={{ overflowWrap: 'anywhere' }}>
          {payer ? `${payer.guestName} · ${payer.lodgingName}` : ownerLabel}
        </Typography>
        {payer && (
          <Typography variant="body2" sx={figure}>
            {`${payer.energyLabel} · ${payer.amountLabel} · ${payer.sinceLabel} · ${payer.priceLabel}`}
          </Typography>
        )}
        {socket && (
          <Typography variant="body2" color="text.secondary">
            {[socket.stateLabel, socket.indexLabel && `Compteur ${socket.indexLabel}`].filter(Boolean).join(' · ')}
          </Typography>
        )}
      </CardContent>
    </Card>
  );
}

export default function EvChargingPage() {
  const [view, setView] = useState(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState(null);
  const { showError } = useToast();

  // Only the latest read lands.
  const seq = useRef(0);
  const load = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const body = await guestAppApi.getEvCharging();
      if (mine === seq.current) { setView(body); setError(false); }
    } catch {
      if (mine === seq.current) setError(true);
    }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const pick = async (reservationId, fromSession) => {
    setBusy(true);
    setRefusal(null);
    try {
      await guestAppApi.setEvPayer(reservationId, fromSession);
      await load();
    } catch (err) {
      const message = err.message || 'Le changement n’a pas pu être enregistré.';
      setRefusal(message);
      showError(message);
    } finally {
      setBusy(false);
    }
  };

  const actions = [{
    icon: <SyncIcon />, tooltip: 'Actualiser', color: 'info', onClick: load,
  }];

  let body;
  if (error && !view) body = <ErrorAlert onRetry={load} />;
  else if (!view) body = <LoadingState variant="skeleton" rows={3} />;
  else if (!view.configured) {
    body = <EmptyState icon={<EvStationOutlinedIcon />} message="Aucune prise de recharge n’est choisie : Studio › Établissement › Recharge VE." />;
  } else {
    const { payer, candidates, session } = view;
    const choices = [];
    if (payer) choices.push({ key: 'owner', label: view.ownerLabel, to: null });
    candidates.forEach((c) => {
      if (!payer || c.reservationId !== payer.reservationId) choices.push({ key: c.reservationId, label: stayText(c), to: c.reservationId });
    });
    const single = choices.length === 1;
    body = (
      <Stack spacing={2}>
        <PayerCard view={view} />
        {view.refusal && <Alert severity="warning">{view.refusal.message}</Alert>}
        {refusal && <Alert severity="error">{refusal}</Alert>}
        {session && payer && !view.refusal && (
          <Alert severity="info" action={(
            <Button color="inherit" size="small" disabled={busy} sx={{ minHeight: 44 }} onClick={() => pick(null, true)}>
              {`Ce n’est pas ${payer.guestName}`}
            </Button>
          )}
          >
            {`Branchée ${session.sinceLabel}. La recharge depuis son branchement passe au propriétaire ou à un autre séjour.`}
          </Alert>
        )}
        {!view.refusal && (choices.length === 0
          ? <Typography color="text.secondary">{NOBODY}</Typography>
          : (
            <Box component="ul" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', gap: 1 }}>
              {choices.map((c) => (
                <li key={c.key}>
                  <Button
                    fullWidth
                    variant="outlined"
                    disabled={busy}
                    onClick={() => pick(c.to, Boolean(session && payer))}
                    sx={{ minHeight: 44, justifyContent: 'flex-start', textAlign: 'left', overflowWrap: 'anywhere' }}
                  >
                    {single || c.to === null ? `Facturer à ${c.label}` : c.label}
                  </Button>
                </li>
              ))}
            </Box>
          ))}
      </Stack>
    );
  }

  return (
    <Box>
      <PageActionBar title="Prise VE" actionsBefore={actions} />
      <Box sx={{ mt: 2, maxWidth: 900 }}>{body}</Box>
    </Box>
  );
}
