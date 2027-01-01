/**
 * EmailHistoryPage — paginated log of every send / failure / acknowledged-skip
 * (specs/emails/email-automation.md §6.5), and the « Simulation » tab of the guest email sequence
 * (specs/emails/guest-email-sequence.md §6.2).
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Box, TableRow, TableCell, Typography, Stack, FormControl, InputLabel,
  Select, MenuItem, Button, TextField, IconButton, Tooltip, Link,
} from '@mui/material';
import { Link as RouterLink, useSearchParams } from 'react-router';
import VisibilityIcon from '@mui/icons-material/Visibility';
import ReplayIcon from '@mui/icons-material/Replay';
import SyncIcon from '@mui/icons-material/Sync';
import DataPageScaffold from '../components/DataPageScaffold';
import PageTabs from '../components/PageTabs';
import StatusBadge from '../components/StatusBadge';
import EmailLogViewDialog from '../components/EmailLogViewDialog';
import EmailManualSendDialog from '../components/EmailManualSendDialog';
import ConfirmDialog from '../components/ConfirmDialog';
import { useToast } from '../components/DialogProvider';
import EmailSequenceSimulation from '../components/EmailSequenceSimulation';
import { emailsApi } from '../services/emailsApi';
import { displayDateTime } from '../utils/formatters';

const PAGE_SIZE = 50;

// Maps the email-log domain status to the shared StatusBadge (specs/design-system/ds-components.md §3.5 — the
// page used to ship its own shadowing StatusBadge with a divergent outlined rendering).
function EmailStatusBadge({ status, channel, statusLabel }) {
  // A public demo renders the e-mail and sends nothing (specs/hosting/public-demo-mode.md rule 4): it says so first.
  if (status === 'sent' && channel === 'simulated') return <StatusBadge status="info" label="Simulé" />;
  // The server names an exceptional send itself (specs/payments/payment-link-lifecycle.md rule 44).
  if (status === 'sent' && statusLabel) return <StatusBadge status="success" label={statusLabel} wrap />;
  if (status === 'sent') {
    return channel === 'manual'
      ? <StatusBadge status="info" label="Envoyé manuellement" />
      : <StatusBadge status="success" label="Envoyé" />;
  }
  if (status === 'failed') return <StatusBadge status="error" label="Échec" />;
  if (status === 'acknowledged-skip') return <StatusBadge status="neutral" label="Ignoré" />;
  return <StatusBadge status="neutral" label={String(status)} />;
}

// specs/emails/outside-stay-email-log.md rule 6 — an e-mail of no stay names its model and says, in one caption, whose it is and where it leads (a link to the fiche when there is one).
function OutsideStayCaption({ outsideStay }) {
  if (!outsideStay || !outsideStay.caption) return null;
  return outsideStay.ficheUrl ? (
    <Link component={RouterLink} to={outsideStay.ficheUrl} variant="caption" underline="hover">{outsideStay.caption}</Link>
  ) : (
    <Typography variant="caption" color="text.secondary">{outsideStay.caption}</Typography>
  );
}

function ModelCell({ row }) {
  if (row.outsideStay) {
    return (
      <Stack>
        <Typography variant="body2">{row.outsideStay.label}</Typography>
        <OutsideStayCaption outsideStay={row.outsideStay} />
      </Stack>
    );
  }
  return (
    <Stack>
      <Typography variant="body2">{row.templateName || <em>(modèle supprimé)</em>}</Typography>
      {row.clientFullName ? (
        <Typography variant="caption" color="text.secondary">{row.clientFullName} · {row.propertyName}</Typography>
      ) : null}
    </Stack>
  );
}

export default function EmailHistoryPage() {
  const { showSuccess, showError } = useToast();
  const [view, setView] = useState('history');
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  // Rule 13 of specs/emails/outside-stay-email-log.md — the notice of a failed e-mail opens the history on `?status=failed`.
  const [searchParams] = useSearchParams();
  const [statusFilter, setStatusFilter] = useState(() => (['sent', 'failed', 'acknowledged-skip'].includes(searchParams.get('status')) ? searchParams.get('status') : ''));
  const [templates, setTemplates] = useState([]);
  const [templateFilter, setTemplateFilter] = useState('');
  const [reservationIdFilter, setReservationIdFilter] = useState('');
  const [viewing, setViewing] = useState(null);
  const [resending, setResending] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const latestRequest = useRef(0);

  const reload = useCallback(async () => {
    latestRequest.current += 1;
    const mine = latestRequest.current;
    setLoading(true);
    try {
      const params = { limit: PAGE_SIZE, offset: page * PAGE_SIZE };
      if (statusFilter) params.status = statusFilter;
      if (templateFilter) params.templateId = templateFilter;
      if (reservationIdFilter) params.reservationId = reservationIdFilter;
      const res = await emailsApi.getEmailHistory(params);
      if (mine !== latestRequest.current) return;
      setRows(res.rows || []);
      setTotal(res.total || 0);
      setLoadFailed(false);
    } catch {
      if (mine !== latestRequest.current) return;
      setLoadFailed(true);
    } finally {
      if (mine === latestRequest.current) setLoading(false);
    }
  }, [page, statusFilter, templateFilter, reservationIdFilter]);

  useEffect(() => {
    emailsApi.getEmailTemplates('picker').then(setTemplates).catch(() => setTemplates([]));
  }, []);
  useEffect(() => { reload(); }, [reload]);

  const maxPage = Math.max(0, Math.ceil(total / PAGE_SIZE) - 1);

  // Rule 9 — the owner of the kind sends it again, to the same address; whatever the answer, the new row (sent or failed) is read.
  const resendOutsideStay = async () => {
    const row = confirming;
    setConfirming(null);
    try {
      const done = await emailsApi.resendHistoryEmail(row.id);
      showSuccess(`E-mail renvoyé à ${done.recipientEmail}.`);
    } catch (error) {
      showError(error.message);
    }
    reload();
  };

  const resendButton = (r) => {
    if (r.outsideStay) {
      const blocked = !r.outsideStay.resendable;
      return (
        <Tooltip title={blocked ? r.outsideStay.resendBlockedReason : 'Renvoyer cet e-mail'}>
          <span>
            <IconButton
              aria-label="Renvoyer cet e-mail"
              aria-disabled={blocked ? 'true' : undefined}
              onClick={() => { if (!blocked) setConfirming(r); }}
              sx={{ minWidth: 44, minHeight: 44, ...(blocked ? { opacity: 0.38, cursor: 'default' } : {}) }}
            >
              <ReplayIcon fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
      );
    }
    return (
      <Tooltip title={r.templateId ? 'Renvoyer cet e-mail' : 'Modèle supprimé — renvoi impossible'}>
        <span>
          <IconButton
            aria-label="Renvoyer cet e-mail"
            disabled={!r.templateId}
            onClick={() => setResending(r)}
            sx={{ minWidth: 44, minHeight: 44 }}
          >
            <ReplayIcon fontSize="small" />
          </IconButton>
        </span>
      </Tooltip>
    );
  };

  const rowActions = (r) => (
    <Box sx={{ display: 'inline-flex', whiteSpace: 'nowrap' }}>
      <Tooltip title="Voir l'e-mail">
        <IconButton aria-label="Voir l'e-mail" onClick={() => setViewing(r)} sx={{ minWidth: 44, minHeight: 44 }}>
          <VisibilityIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      {resendButton(r)}
    </Box>
  );

  const tabs = (
    <PageTabs
      value={view}
      onChange={setView}
      items={[
        { value: 'history', label: 'Historique' },
        { value: 'simulation', label: 'Simulation' },
      ]}
      variant="card"
      ariaLabel="Historique et simulation"
    />
  );

  if (view === 'simulation') return <Box><EmailSequenceSimulation tabs={tabs} /></Box>;

  return (
    <Box>
      <DataPageScaffold
        title="Historique des e-mails"
        topContent={(
          <Box>
            <Box sx={{ mb: 1.5 }}>{tabs}</Box>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              Historique des e-mails pour les séjours en cours et à venir. Chaque envoi est retiré 3 jours
              après l&apos;arrivée, ou après son envoi s&apos;il part plus tard. Les e-mails hors séjour
              (séance, bon cadeau, lien de paiement d&apos;un passage) restent 30 jours après leur envoi.
            </Typography>
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
            <FormControl size="small" sx={{ minWidth: 160 }}>
              <InputLabel>Statut</InputLabel>
              <Select label="Statut" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(0); }}>
                <MenuItem value="">Tous</MenuItem>
                <MenuItem value="sent">Envoyé</MenuItem>
                <MenuItem value="failed">Échec</MenuItem>
                <MenuItem value="acknowledged-skip">Ignoré</MenuItem>
              </Select>
            </FormControl>
            <FormControl size="small" sx={{ minWidth: 220 }}>
              <InputLabel>Modèle</InputLabel>
              <Select label="Modèle" value={templateFilter} onChange={(e) => { setTemplateFilter(e.target.value); setPage(0); }}>
                <MenuItem value="">Tous</MenuItem>
                {templates.map((t) => (
                  <MenuItem key={t.id} value={t.id}>{t.displayName || t.name}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              size="small"
              label="Réservation #"
              value={reservationIdFilter}
              onChange={(e) => { setReservationIdFilter(e.target.value); setPage(0); }}
              sx={{ width: 140 }}
            />
            <Button startIcon={<SyncIcon />} onClick={() => reload()} variant="outlined">
              Actualiser
            </Button>
            </Box>
          </Box>
        )}
        error={loadFailed ? "Impossible de charger l'historique des e-mails." : false}
        onRetry={reload}
        minWidth={920}
        head={(
          <TableRow>
            <TableCell sx={{ fontWeight: 600 }}>Date / heure</TableCell>
            <TableCell sx={{ fontWeight: 600, minWidth: 170 }}>Modèle</TableCell>
            <TableCell sx={{ fontWeight: 600 }}>Destinataire</TableCell>
            <TableCell sx={{ fontWeight: 600 }}>Statut</TableCell>
            <TableCell sx={{ fontWeight: 600 }}>Sujet</TableCell>
            <TableCell align="right" sx={{ fontWeight: 600 }}>Actions</TableCell>
          </TableRow>
        )}
        hasItems={rows.length > 0}
        emptyColSpan={6}
        emptyText={loading ? 'Chargement…' : 'Aucun e-mail dans l\'historique'}
        /* specs/emails/email-history-rolling-window.md rule 10 — cards whenever the table would be clipped. */
        items={rows}
        cardsBelow="md"
        cardsBelowWidth={920}
        getKey={(r) => r.id}
        renderRow={(r) => (
          <TableRow key={r.id} hover>
            {/* Europe/Paris, worded by the server (specs/emails/email-history-rolling-window.md rule 8). */}
            <TableCell>{r.sentAtLabel || displayDateTime(r.sentAt)}</TableCell>
            <TableCell>
              <ModelCell row={r} />
            </TableCell>
            <TableCell>{r.recipientEmail || '—'}</TableCell>
            <TableCell><EmailStatusBadge status={r.status} channel={r.channel} statusLabel={r.statusLabel} /></TableCell>
            <TableCell sx={{ maxWidth: 160, textOverflow: 'ellipsis', whiteSpace: 'nowrap', overflow: 'hidden' }}>
              {r.renderedSubject}
            </TableCell>
            <TableCell align="right">{rowActions(r)}</TableCell>
          </TableRow>
        )}
        renderMobileCard={(r) => (
          <Stack spacing={0.5} sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <Typography variant="body2" sx={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>
                {r.outsideStay ? r.outsideStay.label : (r.templateName || <em>(modèle supprimé)</em>)}
              </Typography>
              <EmailStatusBadge status={r.status} channel={r.channel} statusLabel={r.statusLabel} />
            </Stack>
            {r.outsideStay ? <OutsideStayCaption outsideStay={r.outsideStay} /> : null}
            {!r.outsideStay && r.clientFullName ? (
              <Typography variant="caption" color="text.secondary">{r.clientFullName} · {r.propertyName}</Typography>
            ) : null}
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{r.recipientEmail || '—'}</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{r.renderedSubject}</Typography>
            {r.status === 'failed' && r.errorLabel ? (
              <Typography variant="caption" color="error.main">{r.errorLabel}</Typography>
            ) : null}
            <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between' }}>
              <Typography variant="caption" color="text.secondary">{r.sentAtLabel || displayDateTime(r.sentAt)}</Typography>
              <Box>{rowActions(r)}</Box>
            </Stack>
          </Stack>
        )}
      />

      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 2, px: 2 }}>
        <Typography variant="body2" color="text.secondary">
          {total > 0 ? `Page ${page + 1} / ${maxPage + 1} · ${total} résultat${total > 1 ? 's' : ''}` : ''}
        </Typography>
        <Box>
          <Button onClick={() => setPage(Math.max(0, page - 1))} disabled={page === 0}>Précédent</Button>
          <Button onClick={() => setPage(Math.min(maxPage, page + 1))} disabled={page >= maxPage}>Suivant</Button>
        </Box>
      </Box>

      <EmailLogViewDialog
        open={!!viewing}
        row={viewing}
        onClose={() => setViewing(null)}
      />

      <ConfirmDialog
        open={!!confirming}
        onClose={() => setConfirming(null)}
        onConfirm={resendOutsideStay}
        title="Renvoyer l'e-mail"
        message={confirming ? `Renvoyer « ${confirming.outsideStay.label} » à ${confirming.recipientEmail} ?` : ''}
        confirmLabel="Renvoyer"
        confirmColor="primary"
      />

      <EmailManualSendDialog
        open={!!resending}
        reservationId={resending?.reservationId}
        reservationStartDate={resending?.reservationStartDate}
        defaultTemplateId={resending?.templateId}
        onClose={() => setResending(null)}
        onSent={() => { setResending(null); reload(); }}
      />
    </Box>
  );
}
