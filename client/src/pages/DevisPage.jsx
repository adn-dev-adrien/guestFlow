import React, { useEffect, useState, useCallback } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import {
  Box, Typography, Stack, FormControl, InputLabel, Select, MenuItem,
  Tooltip, TableRow, TableCell,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DownloadIcon from '@mui/icons-material/Download';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import DeleteIcon from '@mui/icons-material/Delete';
import LanguageIcon from '@mui/icons-material/Language';
import DataPageScaffold from '../components/DataPageScaffold';
import OriginBadge from '../components/OriginBadge';
import RowActionsMenu from '../components/RowActionsMenu';
import StatusBadge from '../components/StatusBadge';
import DatesTakenBadge from '../components/DatesTakenBadge';
import { useAppDialogs, useToast } from '../components/DialogProvider';
import { devisApi } from '../services/devisApi';
import useLatestRequest from '../hooks/useLatestRequest';
import { usePlugin } from '../hooks/usePlugins';
import Slot from '../plugins/sdk/Slot';
import { useSlot } from '../plugins/sdk/useSlot';
import { WEBSITE_BOOKING } from '../constants/plugins';
import { displayDate, displayLocalDate, displayLocalTime, formatCurrency } from '../utils/formatters';
import { devisPath } from '../utils/devisPath';
import { visuallyHidden } from '../utils/visuallyHidden';
import { touchHitArea } from '../utils/touchHitArea';

const STATUS_LABELS = {
  draft: 'Brouillon',
  sent: 'Envoyé',
  accepted: 'Accepté',
  converted: 'Converti',
};

// Devis lifecycle → semantic StatusBadge (specs/design-system/ds-components.md §3.5; no filled/secondary chips).
const STATUS_BADGE = {
  draft: 'neutral',
  sent: 'info',
  accepted: 'success',
  converted: 'success',
};

// specs/design-system/ui-review-2026-10-19-operations.md rule 5 — an amount never wraps, in tabular figures.
const AMOUNT = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };

export default function DevisPage() {
  const navigate = useNavigate();
  const { confirm } = useAppDialogs();
  const { showSuccess, showError } = useToast();
  const [devisList, setDevisList] = useState([]);
  // « Sans TVA »: the server says whether the list still has a quote under VAT (`vatShowTtc`); the column says TTC then.
  const notSubject = devisList.length > 0 && devisList[0].vatShowTtc === false;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [statusFilter, setStatusFilter] = useState('');
  // Origin filter (specs/site/public-api.md follow-up): '' = all, 'public' = website booking requests,
  // 'internal' = operator-created devis.
  // `?origin=public` is how the home's « Voir les devis » lands here (specs/devis/devis-created-date-and-home-rows.md rule 8).
  const [searchParams, setSearchParams] = useSearchParams();
  const websiteOn = usePlugin(WEBSITE_BOOKING);
  const [originFilter, setOriginFilter] = useState(() => (['public', 'internal'].includes(searchParams.get('origin')) ? searchParams.get('origin') : ''));
  const activeOrigin = websiteOn ? originFilter : '';

  const changeOrigin = (value) => {
    setOriginFilter(value);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value) next.set('origin', value); else next.delete('origin');
      return next;
    }, { replace: true });
  };

  // specs/reservations/domain-privatization.md §4.2 — what plugins offer beside « Nouveau devis » (« Nouvelle privatisation »).
  const hasPluginActions = useSlot('devis.actions').length > 0;

  const handleCreateDevis = () => {
    navigate('/reservations/new?mode=devis');
  };

  const handleEditDevis = (devis) => navigate(devisPath(devis));

  const beginLoad = useLatestRequest();

  const load = useCallback(async () => {
    const current = beginLoad();
    setLoading(true);
    setLoadError(false);
    try {
      const params = {};
      if (statusFilter) params.status = statusFilter;
      if (activeOrigin) params.requestOrigin = activeOrigin;
      const data = await devisApi.getDevis(params);
      if (current()) setDevisList(data || []);
    } catch (e) {
      if (current()) setLoadError(true);
    } finally {
      if (current()) setLoading(false);
    }
  }, [statusFilter, activeOrigin]);

  useEffect(() => { load(); }, [load]);

  const handleDelete = async (devis) => {
    const ok = await confirm({
      title: 'Supprimer le devis',
      message: `Supprimer le devis ${devis.devisNumber} ? Cette action est irréversible.`,
      confirmLabel: 'Supprimer',
      confirmColor: 'error',
    });
    if (!ok) return;
    try {
      await devisApi.deleteDevis(devis.id);
      showSuccess('Devis supprimé.');
      load();
    } catch (e) {
      showError(e.message || 'Impossible de supprimer le devis.');
    }
  };

  const handleConvert = async (devis) => {
    const ok = await confirm({
      title: 'Confirmer la réservation',
      message: `Convertir le devis ${devis.devisNumber} en réservation ? Les dates seront bloquées.`,
      confirmLabel: 'Confirmer',
      confirmColor: 'success',
    });
    if (!ok) return;
    try {
      let result;
      try {
        result = await devisApi.convertDevisToReservation(devis.id);
      } catch (e) {
        if (e?.code !== 'BEDS_OVER_CAPACITY') throw e;
        const force = await confirm({
          title: 'Lits au-delà de la capacité',
          message: e.message,
          confirmLabel: 'Forcer l\'enregistrement',
          cancelLabel: 'Annuler',
          confirmColor: 'warning',
        });
        if (!force) return;
        result = await devisApi.convertDevisToReservation(devis.id, { forceCapacity: true });
      }
      navigate(`/reservations/${result.reservationId}`);
    } catch (e) {
      showError(e.message || 'Erreur lors de la conversion du devis.');
    }
  };

  const handleOpenPdf = async (devis) => {
    // specs/design-system/ui-review-2026-10-19-operations.md rule 21 — a stale quote's PDF carries a validity date
    // already past: confirm before it leaves.
    if (devis.expired) {
      const ok = await confirm({
        title: 'Devis périmé',
        message: `Le devis ${devis.devisNumber} n'est plus valable : son PDF porte une date de validité passée. Le prolonger depuis sa fiche le re-date aux tarifs actuels.`,
        confirmLabel: 'Télécharger quand même',
      });
      if (!ok) return;
    }
    try {
      const blob = await devisApi.getDevisPdfBlob(devis.id);
      const fileUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = fileUrl;
      link.download = `devis-${devis.devisNumber || devis.id}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(fileUrl);
    } catch (e) {
      showError(e.message || 'Impossible de télécharger le PDF du devis.');
    }
  };

  const devisNumberCell = (d) => (
    <Stack direction="row" spacing={0.75} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
      {/* specs/design-system/ui-review-2026-10-19-operations.md rule 23 — the number is the row's link: Tab reaches
          it, Entrée opens the quote (the rest of the row stays clickable with the mouse). */}
      <Typography
        component={Link}
        to={devisPath(d)}
        onClick={(e) => e.stopPropagation()}
        aria-label={`Ouvrir le devis ${d.devisNumber}`}
        variant="body2"
        sx={{
          fontWeight: 600,
          fontFamily: 'monospace',
          color: 'inherit',
          textDecoration: 'none',
          borderRadius: 0.5,
          // A phone's finger needs 44 px: the link is as tall as a touch target there (rule 26).
          display: 'inline-flex',
          alignItems: 'center',
          minHeight: { xs: 44, md: 'auto' },
          ...touchHitArea,
          '&:hover': { textDecoration: 'underline' },
          '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
        }}
      >
        {d.devisNumber}
      </Typography>
      {/* Origin badge (specs/site/public-api.md follow-up) — booking request from the website. */}
      {websiteOn && d.requestOrigin === 'public' && (
        <Tooltip title="Demande de réservation reçue depuis le site internet">
          <span><StatusBadge status="info" label="Site internet" icon={<LanguageIcon sx={{ fontSize: 14 }} />} /></span>
        </Tooltip>
      )}
      <OriginBadge label={d.originLabel} detail={d.originDetail} />
    </Stack>
  );

  // specs/design-system/ui-review-2026-10-19-operations.md rules 6-7 — one « ⋯ » menu; the PDF stays a visible icon
  // from md (decision 7) and moves into the menu on a phone.
  const rowActions = (d) => (
    <RowActionsMenu
      label={`Actions du devis ${d.devisNumber}`}
      pinned={[{ label: 'Télécharger le PDF', icon: <DownloadIcon fontSize="small" />, onClick: () => handleOpenPdf(d) }]}
      pinnedFrom="md"
      items={[
        { label: 'Modifier', icon: <EditIcon fontSize="small" />, onClick: () => handleEditDevis(d) },
        { label: 'Confirmer en réservation', icon: <CheckCircleIcon fontSize="small" />, onClick: () => handleConvert(d), hidden: d.status === 'converted' },
        { label: 'Supprimer…', icon: <DeleteIcon fontSize="small" />, onClick: () => handleDelete(d), danger: true },
      ]}
    />
  );

  // The quote's status, then « Périmé » when its validity has passed (rule 21 — from the server).
  const statusCell = (d) => (
    <Stack spacing={0.5} sx={{ alignItems: 'flex-start' }}>
      <StatusBadge status={STATUS_BADGE[d.status] || 'neutral'} label={STATUS_LABELS[d.status] || d.status} />
      {d.expired && <StatusBadge status="warning" label="Périmé" />}
      {/* specs/payments/payment-link-lifecycle.md rule 48 — another stay took its nights; the devis stays as it is. */}
      <DatesTakenBadge datesTaken={d.datesTaken} linked={false} />
      {/* specs/site/public-request-abuse-and-grouping.md rules 14, 21 — the guest wrote again after it was sent. */}
      {d.publicUpdatedAfterSendAt && <StatusBadge status="warning" label="Message du client après envoi" wrap />}
    </Stack>
  );

  const filters = (
    <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ alignItems: { sm: 'center' } }}>
      <FormControl size="small" sx={{ minWidth: 160 }}>
        <InputLabel>Statut</InputLabel>
        <Select value={statusFilter} label="Statut" onChange={(e) => setStatusFilter(e.target.value)}>
          <MenuItem value="">Tous</MenuItem>
          {Object.entries(STATUS_LABELS).map(([k, v]) => (
            <MenuItem key={k} value={k}>{v}</MenuItem>
          ))}
        </Select>
      </FormControl>
      {websiteOn && (
        <FormControl size="small" sx={{ minWidth: 180 }}>
          <InputLabel>Origine</InputLabel>
          <Select value={originFilter} label="Origine" onChange={(e) => changeOrigin(e.target.value)}>
            <MenuItem value="">Toutes</MenuItem>
            <MenuItem value="public">Demandes du site internet</MenuItem>
            <MenuItem value="internal">Devis internes</MenuItem>
          </Select>
        </FormControl>
      )}
    </Stack>
  );

  const head = (
    <TableRow>
      <TableCell sx={{ fontWeight: 700 }}>N° Devis</TableCell>
      <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }}>Créé le</TableCell>
      <TableCell sx={{ fontWeight: 700 }}>Statut</TableCell>
      <TableCell sx={{ fontWeight: 700 }}>Client</TableCell>
      <TableCell sx={{ fontWeight: 700 }}>Séjour</TableCell>
      <TableCell sx={{ fontWeight: 700, whiteSpace: 'nowrap' }} align="right">{notSubject ? 'Montant' : 'Montant TTC'}</TableCell>
      <TableCell sx={{ width: 104, position: 'relative' }} align="right">
        <Box component="span" sx={visuallyHidden}>Actions</Box>
      </TableCell>
    </TableRow>
  );

  const renderRow = (d) => (
    <TableRow key={d.id} hover sx={{ cursor: 'pointer' }} onClick={() => handleEditDevis(d)}>
      <TableCell>{devisNumberCell(d)}</TableCell>
      <TableCell sx={{ whiteSpace: 'nowrap' }}>
        <Typography variant="body2" sx={AMOUNT}>{displayLocalDate(d.createdAtParis)}</Typography>
        {d.createdAtParis && <Typography variant="caption" color="text.secondary" sx={AMOUNT}>{displayLocalTime(d.createdAtParis)}</Typography>}
      </TableCell>
      <TableCell onClick={(e) => e.stopPropagation()}>{statusCell(d)}</TableCell>
      <TableCell>
        <Typography variant="body2" sx={{ maxWidth: 160, overflowWrap: 'break-word' }}>{d.firstName} {d.lastName}</Typography>
      </TableCell>
      <TableCell>
        <Typography variant="body2" sx={{ maxWidth: 160, overflowWrap: 'break-word' }}>{d.propertyName || '—'}</Typography>
        <Typography variant="caption" color="text.secondary" sx={AMOUNT}>{displayDate(d.startDate)} → {displayDate(d.endDate)}</Typography>
      </TableCell>
      <TableCell align="right" sx={AMOUNT}>
        <Typography variant="body2" sx={{ fontWeight: 600, ...AMOUNT }}>{formatCurrency(d.totalTtc)}</Typography>
      </TableCell>
      <TableCell align="right" sx={{ py: 0.5, whiteSpace: 'nowrap' }}>{rowActions(d)}</TableCell>
    </TableRow>
  );

  const renderMobileCard = (d) => (
    <Stack spacing={1}>
      <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 1 }}>
        <Box onClick={() => handleEditDevis(d)} sx={{ cursor: 'pointer', minWidth: 0 }}>{devisNumberCell(d)}</Box>
        {statusCell(d)}
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={AMOUNT}>
        Créé le {d.createdAtParis ? `${displayLocalDate(d.createdAtParis)} ${displayLocalTime(d.createdAtParis)}` : '—'}
      </Typography>
      <Box onClick={() => handleEditDevis(d)} sx={{ cursor: 'pointer', minWidth: 0 }}>
        <Typography variant="body2" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{d.firstName} {d.lastName}</Typography>
        {/* specs/design-system/ui-review-2026-10-19-operations.md rule 8 — one caption, a real separator. */}
        <Typography variant="caption" color="text.secondary" display="block">
          {d.propertyName || '—'} · <Box component="span" sx={AMOUNT}>{displayDate(d.startDate)} → {displayDate(d.endDate)}</Box>
        </Typography>
      </Box>
      <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
        <Typography variant="body1" sx={{ fontWeight: 700, ...AMOUNT }}>{formatCurrency(d.totalTtc)}</Typography>
        {rowActions(d)}
      </Stack>
    </Stack>
  );

  return (
    <DataPageScaffold
      title="Devis"
      actionLabel="Nouveau devis"
      actionIcon={<AddIcon />}
      onAction={handleCreateDevis}
      barActions={hasPluginActions ? <Slot name="devis.actions" /> : null}
      topContent={filters}
      loading={loading}
      error={loadError}
      onRetry={load}
      minWidth={820}
      // specs/design-system/ui-review-2026-10-19-operations.md rule 8 — at tablet width the table ran 289 px past
      // its card: cards until lg.
      cardsBelow="lg"
      // Safety net: a row too wide for its card (very long unbroken content) swaps to the cards instead of hiding « Montant » in a scroller.
      cardsWhenOverflow
      head={head}
      emptyText="Aucun devis trouvé."
      items={devisList}
      getKey={(d) => d.id}
      renderRow={renderRow}
      renderMobileCard={renderMobileCard}
    />
  );
}
