import React, { useEffect, useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useSearchParams } from 'react-router';
import {
  Box, Card, CardContent, Typography, Table, TableHead, TableRow,
  TableCell, TableBody, Stack, Chip, Link, Tooltip, IconButton, Divider, useMediaQuery, useTheme, Alert, Button,
} from '@mui/material';
import DescriptionIcon from '@mui/icons-material/Description';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import PersonIcon from '@mui/icons-material/Person';
import EuroIcon from '@mui/icons-material/Euro';
import StorefrontIcon from '@mui/icons-material/Storefront';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import { alpha } from '@mui/material/styles';
import {
  api, PageActionBar, MonthYearPicker, useAuth, userHasRole, ADMIN, formatCurrency, displayDate, useToast,
  ErrorAlert, EmptyState, LoadingState, StatusBadge, PlatformChip, PageTabs, useServerToday, ConfirmDialog,
} from '../sdk';
import AccountingSynthesisTab from './AccountingSynthesisTab';
import AccountingCollectionsTab from './AccountingCollectionsTab';
import PlatformAccountsPage from './PlatformAccountsPage';
import MollieClearingCard from './MollieClearingCard';
import PendingChequesBlock from './PendingChequesBlock';
import SynthesisPeriodBar from './SynthesisPeriodBar';
import { TABS } from './synthesisCopy';

// specs/accounting/accounting-synthesis.md rule 23 — the synthesis's period in the URL, beside the journal's own month.
const PERIOD_PARAMS = { period: 'p', month: 'sm', quarter: 'sq', fiscalYear: 'sfy', from: 'sfrom', to: 'sto' };
const TAB_KEYS = Object.keys(TABS);

// The core page « Indemnités d'annulation » (specs/plugins/plugins-phase-2-hosts.md rule 21).
const COMPENSATIONS_PATH = '/finance/indemnites';

// Visual classification: client (auxiliary debit) = amber, revenue (70xxx) = green,
// VAT (44571xxx) = blue, tourist-tax pass-through (46710000) = purple. Used to colour rows and
// the per-line chip in the journal preview.
const LINE_STYLES = {
  client:  { label: 'Client',  color: 'warning' },
  revenue: { label: 'Produit', color: 'success' },
  vat:     { label: 'TVA',     color: 'info' },
  tax_pass_through: { label: 'Taxe', color: 'secondary' },
  other:   { label: 'Autre',   color: 'default' },
};
// Soft tinted row background from the line's semantic color (specs/design-system/ds-sweep-finance.md §3.10).
const lineBg = (color) => (t) => (color === 'default'
  ? alpha(t.palette.grey[500], 0.08)
  : alpha(t.palette[color].main, 0.08));

/**
 * Comptabilité — read-only page for the accountant role (also accessible to admins).
 * Picks a month + year, lets the user download the monthly sales CSV, and shows a preview table of
 * the platform commissions for that month.
 *
 * Driven by:
 *   - GET /api/accounting/platforms?month=&year=  → preview JSON
 *   - GET /api/accounting/sales.csv?month=&year=  → CSV download
 */

export default function AccountingPage() {
  const { user } = useAuth();
  // Only admins may navigate to a reservation file — the accountant role is read-only-accounting and
  // the server already 403s `/api/reservations/*` for them. The link is hidden at the UI layer too.
  // Uses the central `userHasRole` helper (constants/roles.js) so this stays consistent with the
  // sidebar's gating and survives the legacy `user.role` (string) vs new `user.roles` (array)
  // shape — the helper has a back-compat shim. Direct `user.role === 'admin'` reads silently broke
  // post admin-account-management refactor (sessions carry `roles: ['admin']`, not `role: 'admin'`),
  // and that's exactly what made the client name in the journal entry cease to be a clickable link.
  // Pinned by `__tests__/AccountingPage.regression.test.js`.
  const canOpenReservation = userHasRole(user, ADMIN);
  const navigate = useNavigate();
  const today = new Date();
  // Default to the previous month — accounting work is typically retrospective.
  const defaultDate = useMemo(() => {
    const d = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    return { month: d.getMonth() + 1, year: d.getFullYear() };
  }, []);

  // Month + year are persisted in the URL (`?month=&year=`) so the back-button restores the user's
  // selection after they open a reservation file and return. Each picker change replaces the current
  // history entry (no spurious back-stack noise); navigating to a reservation pushes a new one.
  const [searchParams, setSearchParams] = useSearchParams();
  const month = (() => {
    const m = Number(searchParams.get('month'));
    return Number.isInteger(m) && m >= 1 && m <= 12 ? m : defaultDate.month;
  })();
  const year = (() => {
    const y = Number(searchParams.get('year'));
    return Number.isInteger(y) && y >= 2000 && y <= 9999 ? y : defaultDate.year;
  })();
  // Rule 23 — one URL for the three tabs: a change keeps the other tab's choices.
  const patchParams = (patch) => {
    const next = new URLSearchParams(searchParams);
    Object.entries(patch).forEach(([k, v]) => { if (v == null || v === '') next.delete(k); else next.set(k, String(v)); });
    setSearchParams(next, { replace: true });
  };
  const setMonth = (m) => patchParams({ tab: 'ecritures', month: m, year });
  const setYear = (y) => patchParams({ tab: 'ecritures', month, year: y });
  // A journal link (month + year, the way back from a reservation file) opens « Écritures »; otherwise the synthesis.
  const tabParam = searchParams.get('tab');
  const tab = TAB_KEYS.includes(tabParam) ? tabParam
    : (searchParams.get('month') && searchParams.get('year') ? 'ecritures' : 'synthese');
  const synthesisQuery = Object.fromEntries(Object.entries(PERIOD_PARAMS).map(([key, param]) => [key, searchParams.get(param) || '']));
  const synthesisKey = JSON.stringify(synthesisQuery);
  const setPeriod = (next) => patchParams({
    tab: tab === 'ecritures' ? 'synthese' : tab,
    ...Object.fromEntries(Object.entries(PERIOD_PARAMS).map(([key, param]) => [param, next[key]])),
  });
  const openEntriesMonth = ({ month: m, year: y }) => patchParams({ tab: 'ecritures', month: m, year: y });
  const serverToday = useServerToday();
  const [synthesis, setSynthesis] = useState(null);
  const [synthesisError, setSynthesisError] = useState('');
  const [synthesisLoading, setSynthesisLoading] = useState(true);
  const [synthesisNonce, setSynthesisNonce] = useState(0);
  useEffect(() => {
    let alive = true;
    setSynthesisLoading(true);
    setSynthesisError('');
    // A refused period keeps the selector and the last figures (rule 24): only the message changes.
    Promise.resolve()
      .then(() => api.getAccountingSynthesis(JSON.parse(synthesisKey)))
      .then((d) => { if (alive) setSynthesis(d); })
      .catch((err) => { if (alive) setSynthesisError((err && err.message) || 'Synthèse indisponible.'); })
      .finally(() => { if (alive) setSynthesisLoading(false); });
    return () => { alive = false; };
  }, [synthesisKey, synthesisNonce]);
  // The « Plan comptable » tab's own bar (« Actualiser », « Enregistrer », « Annuler »), shown on that tab only, and the tab switch it blocks while it has unsaved changes.
  const [planBar, setPlanBar] = useState(null);
  const [leavingTo, setLeavingTo] = useState(null);
  const planBarProps = tab === 'plan' && planBar ? Object.fromEntries(Object.entries(planBar).filter(([key]) => key !== 'dirty')) : {};
  const switchTab = (next) => {
    if (tab === 'plan' && next !== 'plan' && planBar && planBar.dirty) setLeavingTo(next);
    else patchParams({ tab: next });
  };
  const [preview, setPreview] = useState(null);
  const [sales, setSales] = useState(null);
  const [loading, setLoading] = useState(false);
  const [salesLoading, setSalesLoading] = useState(false);
  const [downloading, setDownloading] = useState(false);
  // Load failures stay persistent (ErrorAlert + retry); the CSV-download failure toasts
  // (specs/design-system/ds-sweep-finance.md §3.8).
  const [loadError, setLoadError] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const { showError } = useToast();

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setSalesLoading(true);
    setLoadError(false);
    Promise.all([
      api.getAccountingPlatforms(month, year).then((d) => { if (mounted) setPreview(d); }),
      api.getAccountingSales(month, year).then((d) => { if (mounted) setSales(d); }),
    ])
      .catch((err) => { if (mounted) setLoadError({ message: (err && err.status && err.message) || '', toPlan: Boolean(err && err.setting) }); })
      .finally(() => { if (mounted) { setLoading(false); setSalesLoading(false); } });
    return () => { mounted = false; };
  }, [month, year, reloadNonce]);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      const blob = await api.downloadAccountingSalesCsv(month, year);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const mm = String(month).padStart(2, '0');
      a.download = `ventes-${year}-${mm}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      // Rule 16 — the stamp of this download shows in the synthesis's checks.
      setSynthesisNonce((n) => n + 1);
    } catch (err) {
      showError(err.message || 'Téléchargement impossible.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Box>
      <PageActionBar
        title="Comptabilité"
        tabs={(
          <PageTabs
            value={tab}
            onChange={switchTab}
            ariaLabel="Vues de la comptabilité"
            items={[
              { value: 'synthese', label: TABS.synthese },
              { value: 'encaissements', label: TABS.encaissements, count: synthesis ? synthesis.counts.payments : undefined },
              // D-HC13 (rule 43) — the badge counts the entries of the month this tab shows.
              // Rule 52 (V2-9) — no count while its month loads or after it failed: never the previous month's.
              { value: 'ecritures', label: TABS.ecritures, count: sales && !salesLoading && !loadError ? sales.totals.entriesCount : undefined },
              { value: 'plan', label: TABS.plan },
            ]}
          />
        )}
        // The CSV is the journal of one month: offered where that month is chosen.
        actionsBefore={tab === 'ecritures' ? [
          {
            icon: <DescriptionIcon />,
            tooltip: 'Télécharger le CSV des ventes',
            onClick: handleDownload,
            color: 'primary',
            disabled: downloading,
            ariaLabel: 'Télécharger le CSV des ventes',
          },
        ] : []}
        {...planBarProps}
      />

      {tab === 'plan' && <PlatformAccountsPage onBar={setPlanBar} />}
      <ConfirmDialog
        open={Boolean(leavingTo)}
        onClose={() => setLeavingTo(null)}
        onConfirm={() => { const next = leavingTo; setLeavingTo(null); patchParams({ tab: next }); }}
        title="Modifications non enregistrées"
        message="Des modifications ne sont pas enregistrées. Quitter sans enregistrer ?"
        confirmLabel="Quitter sans enregistrer"
        cancelLabel="Rester"
        confirmColor="error"
      />

      {(tab === 'synthese' || tab === 'encaissements') && (
        <Box sx={{ maxWidth: { xs: '100%', lg: 1180 }, mx: 'auto', px: { xs: 0, sm: 1 }, display: 'flex', flexDirection: 'column', gap: 2 }}>
          <SynthesisPeriodBar
            window={synthesis ? synthesis.window : null}
            options={synthesis ? { ...synthesis.periodOptions, fiscalYears: synthesis.fiscalYears } : null}
            today={serverToday || (synthesis && synthesis.today)}
            onChange={setPeriod}
          />
          {synthesisError && (
            <ErrorAlert message={synthesisError} onRetry={() => setSynthesisNonce((n) => n + 1)} />
          )}
          {/* Rule 41 (R2-5) — a period refused on the first load (an old link, a hand-typed URL) leaves a way back. */}
          {synthesisError && !synthesis && (
            <Box>
              <Button variant="outlined" onClick={() => setPeriod({})}>Revenir au mois en cours</Button>
            </Box>
          )}
          {synthesisLoading && !synthesis && <LoadingState label="Chargement de la synthèse…" py={3} />}
          {synthesis && tab === 'synthese' && (
            <AccountingSynthesisTab data={synthesis} canOpenReservation={canOpenReservation} onOpenEntriesMonth={openEntriesMonth} />
          )}
          {synthesis && tab === 'encaissements' && <AccountingCollectionsTab data={synthesis} />}
        </Box>
      )}

      {tab === 'ecritures' && (
      <Box sx={{ maxWidth: { xs: '100%', md: 960 }, mx: 'auto', px: { xs: 0, sm: 1 } }}>
        {loadError && (
          // The server's refusal says what to fix (a missing account): the page names it and leads to the Plan comptable tab, where « Réessayer » could never succeed.
          <ErrorAlert
            message={loadError.message || "Impossible de charger l'aperçu comptable."}
            onRetry={loadError.toPlan ? () => switchTab('plan') : () => setReloadNonce((n) => n + 1)}
            retryLabel={loadError.toPlan ? 'Plan comptable' : undefined}
            sx={{ mb: 2 }}
          />
        )}

        <MonthYearPicker
          month={month}
          year={year}
          onChange={({ month: m, year: y }) => { if (m !== month) setMonth(m); if (y !== year) setYear(y); }}
          description="CSV mensuel des factures de vente (écritures comptables) + détail des commissions plateformes."
        />

        <Card variant="outlined" sx={{ mb: 3 }}>
          <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
            <Stack direction="row" sx={{ mb: 2, flexWrap: 'wrap', gap: 1, alignItems: 'center', justifyContent: 'space-between' }}>
              <Box>
                <Typography variant="sectionHeader">Détail des écritures du mois</Typography>
                <Typography variant="body2" color="text.secondary">
                  Aperçu exact du contenu du CSV : une carte par écriture (encaissement ou remboursement), partie double balancée.
                </Typography>
              </Box>
              {sales && sales.totals.entriesCount > 0 && (
                <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  {/* « écritures » plutôt qu'« encaissements » : le journal mêle désormais les
                      encaissements et les avoirs (specs/payments/reservation-refunds.md §3.4). */}
                  <Chip size="small" label={`${sales.totals.entriesCount} écriture${sales.totals.entriesCount > 1 ? 's' : ''}`} />
                  <StatusBadge
                    status={sales.totals.allBalanced ? 'success' : 'error'}
                    icon={sales.totals.allBalanced ? <CheckCircleIcon /> : <WarningAmberIcon />}
                    label={sales.totals.allBalanced ? 'Tout équilibré' : 'Déséquilibre détecté'}
                  />
                  <Chip size="small" variant="outlined" label={`Total débits ${formatCurrency(sales.totals.totalDebits)}`} />
                </Stack>
              )}
            </Stack>

            {/* specs/payments/reservation-payment-ledger.md rule 43 — entries with no revenue and no VAT. */}
            {!salesLoading && sales && (sales.totals.taxOnlyEntries || []).length > 0 && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                {sales.totals.taxOnlyEntries.length === 1 ? 'Une écriture porte' : `${sales.totals.taxOnlyEntries.length} écritures portent`} tout
                {' '}leur montant sur la taxe de séjour (46710000), sans chiffre d&apos;affaires ni TVA :
                {' '}{sales.totals.taxOnlyEntries.map((e) => `${e.libelle} (${formatCurrency(e.amount)})`).join(', ')}. À vérifier avant l&apos;envoi au cabinet.
              </Alert>
            )}

            {!salesLoading && sales && <PendingChequesBlock pending={sales.pendingCheques} canOpen={canOpenReservation} />}

            {salesLoading && <LoadingState label="Chargement des écritures…" py={2} />}

            {!salesLoading && sales && sales.entries.length === 0 && (
              <EmptyState message="Aucun encaissement pour ce mois — rien à exporter." py={3} />
            )}

            {!salesLoading && sales && sales.entries.length > 0 && (
              <Stack spacing={2}>
                {groupEntries(sales.entries).map((block) => (block.group ? (
                  /* specs/payments/single-payment-at-check-in.md §3.3 rule 13 — one collection, one card. The
                     ventilation underneath is untouched: each bucket keeps its own balanced journal,
                     its own account and its own VAT. */
                  <Box key={block.key} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, p: { xs: 1, sm: 1.5 } }}>
                    <Stack
                      direction={{ xs: 'column', sm: 'row' }}
                      spacing={1}
                      sx={{ alignItems: { sm: 'center' }, justifyContent: 'space-between', mb: 1 }}
                    >
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        Encaissé le {displayDate(block.group.at)} — {formatCurrency(block.group.total)}
                      </Typography>
                      <Chip size="small" variant="outlined" label="Paiement unique" />
                    </Stack>
                    <Stack spacing={2}>
                      {block.entries.map((entry) => (
                        <JournalEntryCard
                          key={`${entry.reservationId}-${entry.kind}-${entry.refundId ?? entry.insuranceCommissionId ?? entry.paidDate}`}
                          entry={entry}
                          canOpenReservation={canOpenReservation}
                        />
                      ))}
                    </Stack>
                  </Box>
                ) : (
                  <JournalEntryCard
                    key={block.key}
                    entry={block.entries[0]}
                    canOpenReservation={canOpenReservation}
                  />
                )))}
              </Stack>
            )}
          </CardContent>
        </Card>

        {/* specs/payments/mollie-rolling-reserve-and-incoming-payments.md rules 30-31 — null without a live Mollie journal. */}
        {!salesLoading && sales && sales.mollie && (
          <MollieClearingCard mollie={sales.mollie} canOpenReservation={canOpenReservation} onOpenReservation={(id) => navigate(`/reservations/${id}`)} />
        )}

        {/* The compensations have their own core page; the journal above still carries their
            entries (specs/plugins/plugins-phase-2-hosts.md rule 21). */}
        <Box sx={{ mt: -1.5, mb: 3, textAlign: { xs: 'left', sm: 'right' } }}>
          <Link component={RouterLink} to={COMPENSATIONS_PATH} variant="body2">
            Indemnités d&apos;annulation →
          </Link>
        </Box>

        <Card variant="outlined">
          <CardContent sx={{ p: { xs: 2, sm: 3 } }}>
            <Stack
              direction={{ xs: 'column', sm: 'row' }}
              spacing={1}
              sx={{ mb: 2, alignItems: { xs: 'flex-start', sm: 'center' }, justifyContent: 'space-between' }}
            >
              <Typography variant="sectionHeader">Encaissements du mois</Typography>
              <Stack spacing={0.5} sx={{ alignItems: { xs: 'flex-start', sm: 'flex-end' } }}>
                {/* Inline legend for the A/S/C badges shown on each row. Discreet — small font
                    + the colour pastilles do the heavy lifting visually. */}
                <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
                  {['deposit', 'balance', 'complement'].map((kind) => (
                    <Stack key={kind} direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
                      <KindBadge kind={kind} />
                      <Typography variant="caption" color="text.secondary">{KIND_LABELS[kind]}</Typography>
                    </Stack>
                  ))}
                </Stack>
                {preview && (
                  <Typography variant="body2" color="text.secondary">
                    Total commissions plateformes : <strong>{formatCurrency(preview.totalCommission)}</strong>
                  </Typography>
                )}
              </Stack>
            </Stack>

            {loading && <LoadingState py={2} />}

            {!loading && preview && preview.rows.length === 0 && (
              <EmptyState message="Aucun encaissement ce mois-là." py={3} />
            )}

            {!loading && preview && preview.rows.length > 0 && (
              <Box sx={{ overflowX: 'auto' }}>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Date</TableCell>
                      <TableCell>Logement</TableCell>
                      <TableCell>Client</TableCell>
                      <TableCell>Plateforme</TableCell>
                      {/* Small badge column with no header label (the badges speak for themselves). */}
                      <TableCell sx={{ width: 32, p: 0.5 }} />
                      <TableCell align="right">Montant hôte</TableCell>
                      <TableCell align="right">Commission</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700, bgcolor: (t) => alpha(t.palette.success.main, 0.08) }}>Net perçu (versement)</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {groupPreviewRows(preview.rows).map((block, idx) => (
                      <EncaissementRow
                        key={block.group ? block.group.id : `r${idx}`}
                        block={block}
                        canOpenReservation={canOpenReservation}
                        onOpen={(id) => navigate(`/reservations/${id}`)}
                      />
                    ))}
                  </TableBody>
                </Table>
              </Box>
            )}
          </CardContent>
        </Card>
      </Box>
      )}
    </Box>
  );
}

/**
 * Une ligne du tableau « Encaissements du mois » (specs/payments/single-payment-at-check-in.md §3.3 rule 13).
 *
 * Une collecte = une ligne. Quand elle réunit plusieurs échéances, la ligne porte le TOTAL réellement
 * encaissé — le montant qu'on retrouve sur le relevé bancaire — une puce « Paiement unique », et se
 * déplie sur le détail par échéance. Sinon c'est la ligne d'avant, inchangée.
 */
export function EncaissementRow({ block, canOpenReservation, onOpen }) {
  const [open, setOpen] = useState(false);
  const first = block.rows[0];
  const clickable = canOpenReservation && first.reservationId != null;
  const grouped = Boolean(block.group);
  // Sur un groupe, les colonnes d'argent sont les totaux du serveur : le mouvement bancaire est unique.
  const encaissement = grouped ? first.groupEncaissement : first.encaissement;
  const commission = grouped ? first.groupCommission : first.commission;
  const net = grouped ? first.groupNet : first.net;
  const openFiche = clickable ? () => onOpen(first.reservationId) : undefined;

  return (
    <>
      <TableRow
        hover={clickable}
        onClick={openFiche}
        sx={clickable ? { cursor: 'pointer' } : undefined}
      >
        <TableCell>{displayDate(grouped ? block.group.at : first.date)}</TableCell>
        <TableCell>{first.propertyName || '—'}</TableCell>
        <TableCell>{first.client}</TableCell>
        <TableCell><PlatformChip platform={first.platform} /></TableCell>
        <TableCell sx={{ width: 32, p: 0.5 }}>
          {grouped ? (
            <Tooltip title={open ? 'Masquer le détail' : `Paiement unique — ${block.rows.length} échéances`}>
              {/* `stopPropagation` : déplier n'est pas ouvrir la fiche — toute la ligne y mène. */}
              <IconButton
                size="small"
                aria-label="Détail du paiement unique"
                onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}
              >
                {open ? <ExpandLessIcon fontSize="small" /> : <ExpandMoreIcon fontSize="small" />}
              </IconButton>
            </Tooltip>
          ) : <KindBadge kind={first.kind} />}
        </TableCell>
        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {formatCurrency(encaissement)}
        </TableCell>
        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {commission == null ? '—' : `− ${formatCurrency(commission)}`}
        </TableCell>
        <TableCell align="right" sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', bgcolor: (t) => alpha(t.palette.success.main, 0.08) }}>
          {formatCurrency(net)}
        </TableCell>
      </TableRow>
      {/* Le détail par échéance reste atteignable : la ventilation comptable, elle, n'a pas fusionné. */}
      {grouped && open && block.rows.map((r, i) => (
        <TableRow key={`${block.group.id}-${i}`} sx={{ bgcolor: (t) => alpha(t.palette.grey[500], 0.04) }}>
          <TableCell sx={{ color: 'text.secondary', pl: 4 }}>{displayDate(r.date)}</TableCell>
          <TableCell colSpan={3} sx={{ color: 'text.secondary' }}>{KIND_LABELS[r.kind] || r.kind}</TableCell>
          <TableCell sx={{ width: 32, p: 0.5 }}><KindBadge kind={r.kind} /></TableCell>
          <TableCell align="right" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(r.encaissement)}</TableCell>
          <TableCell align="right" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{r.commission == null ? '—' : `− ${formatCurrency(r.commission)}`}</TableCell>
          <TableCell align="right" sx={{ color: 'text.secondary', fontVariantNumeric: 'tabular-nums' }}>{formatCurrency(r.net)}</TableCell>
        </TableRow>
      ))}
    </>
  );
}

// ─── JournalEntryCard ──────────────────────────────────────────────────────────────────────────
// One card per encaissement. Header shows the date, kind (acompte / solde), client, encaissement TTC,
// and the platform info if non-direct. The body is a balanced mini-journal coloured by line type.

/**
 * specs/payments/single-payment-at-check-in.md §3.3 rule 13 — fold the entries that were ONE collection into
 * one block, in place, without reordering anything else. A group of one falls back to a plain card:
 * a lone entry is an ordinary payment, and framing it would announce a grouping that isn't one.
 */
export function groupEntries(entries) {
  return foldPaymentGroups(entries, 'entries', (entry, position, groupId) => {
    // A Mollie credit has no reservation: two of the same day would share a key without its position.
    const plain = `${entry.reservationId}-${entry.kind}-${entry.refundId ?? entry.insuranceCommissionId ?? entry.paidDate}${entry.direction === 'mollie' ? `-m${position}` : ''}`;
    return { key: groupId ? `g-${groupId}` : plain };
  });
}

// Group by `paymentGroup.id` in first-seen order; a group that ended up with a single item (the other bucket
// fell in another month, or was dropped as a pure-tax entry) reads as an ordinary payment.
function foldPaymentGroups(items, field, blockKey) {
  const blocks = [];
  const byGroup = new Map();
  items.forEach((item, position) => {
    const id = item.paymentGroup?.id;
    const seen = id && byGroup.get(id);
    if (seen) { seen[field].push(item); return; }
    const block = { ...blockKey(item, position, id), group: id ? item.paymentGroup : null, [field]: [item] };
    if (id) byGroup.set(id, block);
    blocks.push(block);
  });
  return blocks.map((b) => (b.group && b[field].length < 2 ? { ...b, group: null } : b));
}

/**
 * specs/payments/single-payment-at-check-in.md §3.3 rule 13 — le tableau des encaissements montre UNE ligne par
 * collecte, pas une par échéance.
 *
 * Écrit dans la spec dès la v2.9.0 mais jamais construit : le tableau listait deux encaissements pour
 * un seul mouvement bancaire, pendant que la carte de journal juste au-dessus les regroupait déjà.
 * L'opérateur lisait donc deux versements là où il n'y en avait qu'un (constaté en production le
 * 2026-09-01, réservations 99281 et 12).
 *
 * Même contrat que `groupEntries` : un groupe qui ne réunit qu'une ligne redevient une ligne
 * ordinaire — nommer « paiement unique » une collecte qui ne groupe rien serait un mensonge.
 */
export function groupPreviewRows(rows) {
  return foldPaymentGroups(rows || [], 'rows', () => ({}));
}

const KIND_LABELS = {
  deposit: 'Acompte', balance: 'Solde', complement: 'Complément',
  endOfStayComplement: 'Complément fin de séjour', midStayComplement: 'Prestations en séjour',
  // specs/payments/reservation-refunds.md §3.4 rule 25 — an avoir: same journal, sides mirrored.
  refund: 'Remboursement',
  // accounting-books-the-money-collected rule 19 — a tax that fell, settled with no money moving.
  taxFall: 'Taxe de séjour ajustée',
  // specs/payments/cancellation-compensation.md §6.3 — money in, but for a stay that never happened.
  compensation: "Indemnité d'annulation",
  // specs/sas/arrival-payment-detail-and-adjustment.md §3.4 — les deux faces de « ce que le client a
  // vraiment remis » pour un paiement unique : une remise consentie à la porte, ou un pourboire.
  discount: 'Rabais accordé',
  tip: 'Pourboire',
  // specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 28 — what Mollie owes / has paid, through its clearing account.
  mollie: 'Mollie',
  // A sale outside a stay (a bath, a gift voucher, the counter) and the other kinds the journal books.
  standalone: 'Vente hors séjour', standaloneRefund: 'Remboursement', standaloneTip: 'Pourboire', penalty: 'Pénalité plateforme',
  // specs/plugins/meetch-cancellation-insurance.md rule 39 — what the insurer owes the domain on a policy sold.
  insuranceCommission: 'Commission d’assurance',
};

// Tight single-letter badge so the encaissements table can show the kind without eating a
// full column. Same colour palette as the journal cards' kind chip (amber / blue / purple).
const KIND_BADGE_STYLES = {
  deposit:    { letter: 'A', color: 'warning.contrastText', bgcolor: 'warning.main' },
  balance:    { letter: 'S', color: 'info.contrastText',    bgcolor: 'info.main' },
  complement: { letter: 'C', color: 'secondary.contrastText', bgcolor: 'secondary.main' },
  compensation: { letter: 'I', color: 'success.contrastText', bgcolor: 'success.main' },
  discount: { letter: 'R', color: 'warning.contrastText', bgcolor: 'warning.main' },
  tip: { letter: 'P', color: 'success.contrastText', bgcolor: 'success.main' },
};

function KindBadge({ kind }) {
  const style = KIND_BADGE_STYLES[kind];
  if (!style) return null;
  return (
    <Tooltip title={KIND_LABELS[kind] || ''} arrow>
      <Box
        component="span"
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 20,
          height: 20,
          borderRadius: '50%',
          fontSize: 11,
          fontWeight: 700,
          color: style.color,
          bgcolor: style.bgcolor,
          lineHeight: 1,
        }}
      >
        {style.letter}
      </Box>
    </Tooltip>
  );
}

const MONO_AMOUNT_SX = { fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', fontWeight: 700 };

/**
 * The journal lines on a phone: one stacked row per line, the amount always in view on the right
 * (specs/design-system/ds-components.md rule 23). The five-column table needs ~470 px and the card clips it.
 */
function JournalLinesCompact({ entry }) {
  return (
    <Stack divider={<Divider flexItem />} data-testid="journal-lines-compact">
      {entry.lines.map((line, idx) => {
        const s = LINE_STYLES[line.type] || LINE_STYLES.other;
        return (
          <Box key={idx} data-testid="journal-line" sx={{ px: 2, py: 1, bgcolor: lineBg(s.color), display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Chip size="small" color={s.color} variant="filled" label={s.label} sx={{ height: 22 }} />
                <Box sx={{ fontFamily: 'monospace', fontWeight: 600, fontSize: '0.85rem' }}>{line.compte}</Box>
              </Stack>
              {line.accountLabel && (
                <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', lineHeight: 1.2, mt: 0.5 }}>
                  {line.accountLabel}
                </Typography>
              )}
              <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', overflowWrap: 'anywhere' }}>
                {line.libelle}
              </Typography>
            </Box>
            <Box sx={{ textAlign: 'right', flexShrink: 0 }}>
              {line.debit != null && (
                <>
                  <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>Débit</Typography>
                  <Typography variant="body2" sx={MONO_AMOUNT_SX}>{formatCurrency(line.debit)}</Typography>
                </>
              )}
              {line.credit != null && (
                <>
                  <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>Crédit</Typography>
                  <Typography variant="body2" sx={MONO_AMOUNT_SX}>{formatCurrency(line.credit)}</Typography>
                </>
              )}
              {line.debit == null && line.credit == null && <Typography variant="body2">—</Typography>}
            </Box>
          </Box>
        );
      })}
      <Box sx={{ px: 2, py: 1, bgcolor: 'grey.100', display: 'flex', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap' }}>
        <Typography variant="body2" sx={{ fontWeight: 700 }}>Σ</Typography>
        <Typography variant="body2" sx={MONO_AMOUNT_SX}>
          Débit {formatCurrency(entry.sumDebits)} · Crédit {formatCurrency(entry.sumCredits)}
        </Typography>
      </Box>
    </Stack>
  );
}

export function JournalEntryCard({ entry, canOpenReservation = false }) {
  const theme = useTheme();
  const compact = useMediaQuery(theme.breakpoints.down('sm'));
  const isPlatform = Boolean(entry.platform.platform);
  // An avoir reads « argent rendu » : warning-toned chip, an explicit minus on the amount, and no
  // « % du séjour » caption (a refund covers no share of it — the server sends `stayShare: null`).
  const isRefund = entry.direction === 'refund';
  // A compensation outlived its reservation (approving the cancellation deleted it), so the client
  // name must NOT link to a reservation page that would 404.
  const isCompensation = entry.direction === 'compensation';
  // specs/sas/arrival-payment-detail-and-adjustment.md §3.4 — ni l'une ni l'autre ne couvre une part du
  // séjour : la remise en retire, le pourboire s'y ajoute sans rien vendre. Les deux sortent donc du
  // libellé « N % du séjour », qui n'aurait aucun sens sur elles.
  const isDiscount = entry.direction === 'discount';
  const isTip = entry.direction === 'tip';
  // Rules 28-31 — a Mollie entry moves the clearing account: no « share of the stay », and a credit has no fiche to open.
  const isMollie = entry.direction === 'mollie';
  // A tax that fell after it was collected: settled by an entry where no money moves, so no « share of the stay ».
  const isTaxFall = entry.direction === 'taxFall';
  const isInsuranceCommission = entry.direction === 'insuranceCommission';
  const isDeduction = isRefund || isDiscount || Boolean(entry.reversed);
  // The invoice the CSV carries in `Pièce`: a stay payment's, or the one of a sale outside a stay.
  const pieceNumber = entry.invoiceNumber || (entry.standalone && entry.standalone.invoiceNumber) || null;
  const clientNode = canOpenReservation && !isCompensation && entry.reservationId != null ? (
    <Link
      component={RouterLink}
      to={`/reservations/${entry.reservationId}`}
      underline="hover"
      sx={{ fontWeight: 600, fontSize: '0.875rem' }}
    >
      {entry.libelle}
    </Link>
  ) : (
    <Typography variant="body2" sx={{ fontWeight: 600 }}>{entry.libelle}</Typography>
  );
  return (
    <Card variant="outlined" sx={{ borderColor: entry.balanced ? 'divider' : 'error.main' }}>
      <Box
        sx={{
          px: { xs: 2, sm: 3 }, py: 1.5,
          bgcolor: 'grey.50',
          borderBottom: '1px solid', borderColor: 'divider',
          display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 1.5,
        }}
      >
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ alignItems: { xs: 'flex-start', sm: 'center' } }}>
          <Chip
            size="small"
            color="primary"
            variant="outlined"
            label={`${String(entry.day).padStart(2, '0')}/${String(entry.month).padStart(2, '0')}/${entry.year}`}
          />
          <Chip
            size="small"
            color={isDeduction ? 'warning' : ((isCompensation || isTip) ? 'success' : (isMollie ? 'info' : 'default'))}
            label={entry.kind === 'installment' && entry.installmentNumber ? `Échéance ${entry.installmentNumber}` : (KIND_LABELS[entry.kind] || (entry.kind === 'installment' ? 'Échéance' : entry.kind))}
          />
          {pieceNumber && <Typography variant="caption" color="text.secondary">Pièce {pieceNumber}</Typography>}
          <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
            <PersonIcon fontSize="small" sx={{ color: 'text.secondary' }} />
            {clientNode}
          </Stack>
          {(isPlatform || (isCompensation && entry.platformName)) && (
            <Chip
              size="small"
              color="info"
              variant="outlined"
              icon={<StorefrontIcon />}
              label={isCompensation ? entry.platformName : entry.platform.platform}
            />
          )}
        </Stack>
        <Stack direction="row" spacing={1.5} sx={{ alignItems: 'center' }}>
          <Stack sx={{ alignItems: 'flex-end' }}>
            <Stack direction="row" spacing={0.5} sx={{ alignItems: 'center' }}>
              <EuroIcon fontSize="small" sx={{ color: 'text.secondary' }} />
              <Typography variant="subtitle1" sx={{ fontWeight: 700, color: isDeduction ? 'warning.dark' : 'inherit' }}>
                {isDeduction ? '− ' : ''}{formatCurrency(entry.encaissementTtc)}
              </Typography>
            </Stack>
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>
              {isRefund && (entry.refundReason || 'Remboursement au client')}
              {isCompensation && (entry.compensationStay?.startDate
                ? `Séjour annulé du ${displayDate(entry.compensationStay.startDate)} au ${displayDate(entry.compensationStay.endDate)}`
                : 'Séjour annulé')}
              {isDiscount && "Réduction accordée sur l'hébergement"}
              {isTip && 'Pourboire remis par le client'}
              {isMollie && 'Compte d’attente Mollie'}
              {isTaxFall && 'Sans encaissement'}
              {isInsuranceCommission && (entry.reversed ? 'Baisse de la prime ou police annulée' : 'Déduite de la prime due à l’assureur')}
              {entry.standalone && !isRefund && !isTip && entry.standalone.label !== KIND_LABELS[entry.kind] && entry.standalone.label}
              {!entry.standalone && entry.kind !== 'penalty' && !isRefund && !isCompensation && !isDiscount && !isTip && !isMollie && !isTaxFall && !isInsuranceCommission
                && `${Math.round(((entry.stayShare ?? entry.fraction) || 0) * 100)} % du séjour (${formatCurrency(entry.finalPrice)})`}
            </Typography>
          </Stack>
          <StatusBadge
            status={entry.balanced ? 'success' : 'error'}
            icon={entry.balanced ? <CheckCircleIcon /> : <WarningAmberIcon />}
            label={entry.balanced ? 'Équilibré' : 'Déséquilibré'}
          />
        </Stack>
      </Box>

      {isPlatform && (
        <Box sx={{ px: { xs: 2, sm: 3 }, py: 1, bgcolor: (t) => alpha(t.palette.info.main, 0.04), borderBottom: '1px dashed', borderColor: 'divider' }}>
          <Stack direction="row" spacing={3} sx={{ alignItems: 'center', flexWrap: 'wrap' }}>
            <Typography variant="caption" color="text.secondary">
              Montant hôte : <strong>{formatCurrency(entry.platform.gross ?? entry.encaissementTtc)}</strong>
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Commission plateforme : <strong>− {formatCurrency(entry.platform.commission)}</strong>
            </Typography>
            <Typography variant="caption" sx={{ color: 'success.dark' }}>
              Net perçu (versement) : <strong>{formatCurrency(entry.platform.net)}</strong>
            </Typography>
          </Stack>
        </Box>
      )}

      {compact ? <JournalLinesCompact entry={entry} /> : (
      <Table size="small" sx={{ '& td, & th': { borderColor: (t) => alpha(t.palette.common.black, 0.06) } }}>
        <TableHead>
          <TableRow sx={{ bgcolor: 'grey.50' }}>
            <TableCell sx={{ width: 80 }}>Type</TableCell>
            <TableCell sx={{ width: 170 }}>Compte</TableCell>
            <TableCell>Libellé</TableCell>
            <TableCell align="right" sx={{ width: 110 }}>Débit</TableCell>
            <TableCell align="right" sx={{ width: 110 }}>Crédit</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {entry.lines.map((line, idx) => {
            const s = LINE_STYLES[line.type] || LINE_STYLES.other;
            return (
              <TableRow key={idx} sx={{ bgcolor: lineBg(s.color) }}>
                <TableCell>
                  <Chip size="small" color={s.color} variant="filled" label={s.label} sx={{ height: 22 }} />
                </TableCell>
                <TableCell sx={{ fontSize: '0.85rem' }}>
                  <Box sx={{ fontFamily: 'monospace', fontWeight: 600 }}>{line.compte}</Box>
                  {line.accountLabel && (
                    <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', lineHeight: 1.2 }}>
                      {line.accountLabel}
                    </Typography>
                  )}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary' }}>{line.libelle}</TableCell>
                <TableCell align="right" sx={{ fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', fontWeight: line.debit != null ? 700 : 400 }}>
                  {line.debit != null ? formatCurrency(line.debit) : '—'}
                </TableCell>
                <TableCell align="right" sx={{ fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', fontWeight: line.credit != null ? 700 : 400 }}>
                  {line.credit != null ? formatCurrency(line.credit) : '—'}
                </TableCell>
              </TableRow>
            );
          })}
          <TableRow sx={{ bgcolor: 'grey.100' }}>
            <TableCell colSpan={3} sx={{ fontWeight: 700 }}>Σ</TableCell>
            <TableCell align="right" sx={{ fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{formatCurrency(entry.sumDebits)}</TableCell>
            <TableCell align="right" sx={{ fontFamily: 'monospace', fontVariantNumeric: 'tabular-nums', fontWeight: 700 }}>{formatCurrency(entry.sumCredits)}</TableCell>
          </TableRow>
        </TableBody>
      </Table>
      )}
    </Card>
  );
}
