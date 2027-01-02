// Suivi financier — one dashboard, one window (specs/accounting/finance-dashboard-redesign.md). The page renders
// the server's `/finance/dashboard` payload and, for the tile that is open, its detail table: every
// figure, total, ratio and French sentence comes ready-made. Local state is the URL (window + logement)
// and which tile is open.
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Box, Button, Card, CardContent, Grid, MenuItem, TextField, Typography, useMediaQuery, useTheme } from '@mui/material';
import SyncIcon from '@mui/icons-material/Sync';
import PointOfSaleIcon from '@mui/icons-material/PointOfSale';
import PageActionBar from '../components/PageActionBar';
import LoadingState from '../components/LoadingState';
import ErrorAlert from '../components/ErrorAlert';
import PeriodSelector, { customWindowError } from '../components/PeriodSelector';
import ChoiceCardStrip from '../components/ChoiceCardStrip';
import InsightCard from '../components/InsightCard';
import SelectableTile from '../components/SelectableTile';
import FinanceHero from '../components/FinanceHero';
import VatFranchiseCard from '../components/VatFranchiseCard';
import FinanceDetailPanel from '../components/FinanceDetailPanel';
import CashProjectionChart from '../components/CashProjectionChart';
import DefinitionButton from '../components/DefinitionButton';
import MonthlyRevenueChart from '../components/MonthlyRevenueChart';
import SegmentedSelect from '../components/SegmentedSelect';
import SmallMultiplesLineChart from '../components/SmallMultiplesLineChart';
import BookingPaceCard from '../components/BookingPaceCard';
import NoComparisonNotice from '../components/NoComparisonNotice';
import TrendChart from '../components/TrendChart';
import { comparisonPill, rateOneDecimal, perNightAmount } from '../utils/comparisonPill';
import { TILE_DEFINITIONS, HERO_DEFINITIONS, CASH_PROJECTION_DEFINITION, REVENUE_BY_OPTIONS, REVENUE_BY_CAPTIONS } from '../constants/financeDefinitions';
import FinanceDataChecksCard from '../components/FinanceDataChecksCard';
import StandaloneSaleDialog from '../components/StandaloneSaleDialog';
import StandaloneSalesTodayCard from '../components/StandaloneSalesTodayCard';
import { seriesColor } from '../utils/chartColors';
import { formatCurrency, formatCurrencyRounded, plural } from '../utils/formatters';
import { financeApi } from '../services/financeApi';
import { reservationsApi } from '../services/reservationsApi';
import useLatestRequest from '../hooks/useLatestRequest';
import { localIsoToday } from '../utils/isoDay';
import useServerToday from '../hooks/useServerToday';

const DETAIL_ID = 'finance-detail';
// « Vente hors séjour » (specs/pricing/pricing-components.md rule 53): the bar's tooltip on a desktop, the page's button on a phone.
const NEW_SALE_LABEL = 'Vente hors séjour';
const capitalise = (text) => (text ? text.charAt(0).toUpperCase() + text.slice(1) : text);
const percent = (x) => (x == null ? '—' : `${Math.round(x * 100)} %`);
const shortDate = (iso) => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '');
// « prochain le 18/11 » — the ISO day of the tile, written the way the server writes its own short dates.
const FORMAT = { amount: formatCurrencyRounded, perNight: perNightAmount, percent, date: shortDate };
// The browser's own calendar day, never the UTC one (rule 37).
const iso = (d) => localIsoToday(d);

// « 23 paiements · prochain le 28 nov. 2026 », or « tout est encaissé » (specs/planning/mobile-dashboard-exercise-cash.md rule 11).
const toCollectCaption = (t) => {
  if (!t.payments) return 'tout est encaissé';
  const count = plural(t.payments, 'paiement');
  return t.nextDateLabel ? `${count} · prochain le ${t.nextDateLabel}` : `${count} · tous en retard`;
};

// The tiles, in order, each with what its figure reads from `dashboard.tiles` (rule 13).
const TILES = [
  { key: 'collected', label: 'Encaissé', dot: 'success.main', read: (t) => [formatCurrencyRounded(t.amount), t.shareOfRevenue == null ? '' : `${percent(t.shareOfRevenue)} du chiffre d'affaires`] },
  { key: 'toCollect', label: 'À encaisser', dot: 'secondary.main', read: (t) => [formatCurrencyRounded(t.amount), toCollectCaption(t)] },
  // specs/accounting/finance-internal-cash-and-plugin-activity.md rule 6 — the caisse interne, beside the revenue and never inside it.
  { key: 'internalCash', label: 'Caisse interne', dot: 'chart.upcoming', read: (t) => [formatCurrencyRounded(t.amount), 'hors compta'] },
  // Rule 12 — a plugin card's units (« Séances », « Bons vendus »), named by the server.
  { key: 'units', label: (t) => capitalise(t.label), dot: 'primary.main', read: (t) => [String(t.count), 'sur la période'] },
  { key: 'incoming', label: 'Versements', dot: 'info.main', read: (t) => [formatCurrencyRounded(t.amount), t.clients ? `${plural(t.clients, 'client')}${t.nextDateLabel ? ` · prochain le ${t.nextDateLabel}` : ''}` : 'rien à recevoir'] },
  { key: 'late', label: 'En retard', dot: 'error.main', read: (t) => [formatCurrencyRounded(t.amount), t.stays ? `${plural(t.stays, 'séjour')} · tous exercices` : 'rien à relancer'], alert: (t) => t.stays > 0 },
  // specs/accounting/finance-channels-and-stays.md rule 7 — the count alone: the title says what it counts.
  { key: 'stays', label: 'Séjours', dot: 'info.main', read: (t) => [String(t.count), `${t.upcoming} à venir`] },
  { key: 'properties', label: 'Logements', dot: 'primary.main', read: (t) => (t.count === 1 && t.name ? [formatCurrencyRounded(t.revenue), t.name] : [String(t.count), t.leader ? `en tête : ${t.leader}` : '']) },
  // specs/accounting/finance-insurance-commission.md rule 2 — what the insurance sales earn, already inside the revenue.
  { key: 'insurance', label: 'Assurance', dot: 'primary.main', read: (t) => [formatCurrency(t.amount), t.count ? plural(t.count, 'assurance') : (t.lines ? 'commission reprise' : 'aucune assurance')] },
  { key: 'channels', label: 'Canaux', dot: 'chart.channels', read: (t) => [formatCurrencyRounded(t.commission), 'de commissions'] },
];

// specs/accounting/finance-revpar-year-over-year.md rule 16 — the figures that carry a year-over-year pill, and how
// last year's value is written in it.
const TILE_PILLS = { collected: formatCurrencyRounded, stays: (n) => String(n), internalCash: formatCurrencyRounded };
// Rule 24 — the per-night amounts to the cent under 100 €.
const HERO_PILLS = {
  nights: (n) => n.toLocaleString('fr-FR'), occupancy: rateOneDecimal,
  revenuePerNight: perNightAmount, revPar: perNightAmount,
};
const pillsOf = (comparison, formats) => Object.fromEntries(Object.entries(formats).map(([k, f]) => [k, comparisonPill(comparison && comparison.metrics[k], f)]));
const percentAxis = (x) => `${Math.round(x * 100)} %`;

export default function FinancePage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  // Rule 4 — the window and the logement live in the URL, so « back » from a reservation restores them.
  const params = {
    fiscalYear: searchParams.get('exercice') || '',
    period: searchParams.get('periode') || 'fy',
    month: searchParams.get('mois') || '',
    from: searchParams.get('du') || '',
    to: searchParams.get('au') || '',
    propertyId: searchParams.get('logement') || '',
  };
  const setParams = (next) => {
    const map = { fiscalYear: 'exercice', period: 'periode', month: 'mois', from: 'du', to: 'au', propertyId: 'logement' };
    const out = new URLSearchParams(searchParams);
    Object.entries(next).forEach(([k, v]) => { if (v == null || v === '' || (k === 'period' && v === 'fy')) out.delete(map[k]); else out.set(map[k], String(v)); });
    setSearchParams(out, { replace: true });
  };
  // specs/pricing/booking-pace-readability.md rule 1 — the pace card's horizon rides in the URL (`pace=`) without
  // reloading the dashboard.
  const paceHorizon = searchParams.get('pace') === 'rolling' ? 'rolling' : 'fy';
  const setPaceHorizon = (next) => {
    const out = new URLSearchParams(searchParams);
    if (next === 'fy') out.delete('pace'); else out.set('pace', next);
    setSearchParams(out, { replace: true });
  };
  // specs/accounting/finance-revenue-by-stay-night.md rule 12 — « Revenu par mois » by the date of the stay rides in the
  // URL (`revenu=sejour`, absent = date de paiement); both lists come with the dashboard, so it never reloads it.
  const revenueBy = searchParams.get('revenu') === 'sejour' ? 'sejour' : 'paiement';
  const setRevenueBy = (next) => {
    const out = new URLSearchParams(searchParams);
    if (next === 'paiement') out.delete('revenu'); else out.set('revenu', next);
    setSearchParams(out, { replace: true });
  };
  const paramsKey = (() => { const out = new URLSearchParams(searchParams); out.delete('pace'); out.delete('revenu'); return out.toString(); })();
  // Rule 51 — a link to a custom window the server refuses (a date missing or not a real day, reversed, too
  // wide, outside the window) is not sent: the page shows the period selector with the message, so the
  // window can be fixed in place.
  const today = useServerToday() || localIsoToday();
  const periodRefusal = params.period === 'custom' ? customWindowError(params.from, params.to, today) : '';

  const [dashboard, setDashboard] = useState(null);
  const [loadError, setLoadError] = useState(null);
  // Rule 57 — the refusal's code: « Exercice en cours » answers `UNKNOWN_EXERCISE` only.
  const [loadErrorCode, setLoadErrorCode] = useState(null);
  const [tile, setTile] = useState(null);
  const [detail, setDetail] = useState({ key: null, data: null, loading: false, error: false });
  const [staysScope, setStaysScope] = useState('window');
  // « Reçus ces 30 derniers jours » of « Versements à venir » (specs/payments/mollie-rolling-reserve-and-incoming-payments.md rule 24).
  const [incomingRecent, setIncomingRecent] = useState(false);

  const beginDashboard = useLatestRequest();
  const beginDetail = useLatestRequest();

  const loadDashboard = useCallback(async () => {
    const current = beginDashboard();
    if (periodRefusal) {
      setLoadError(null);
      setDashboard(null);
      return;
    }
    try {
      setLoadError(null);
      const answer = await financeApi.getFinanceDashboard(params);
      if (current()) setDashboard(answer);
    } catch (err) {
      if (current()) {
        setLoadError((err && err.error) || 'Impossible de charger les données financières.');
        setLoadErrorCode((err && err.code) || null);
      }
    }
  }, [paramsKey, periodRefusal]);

  const detailKey = `${tile}|${paramsKey}|${staysScope}|${incomingRecent}`;
  const loadDetail = useCallback(async () => {
    const current = beginDetail();
    if (!tile) return;
    setDetail((d) => ({ key: detailKey, data: d.key === detailKey ? d.data : null, loading: true, error: false }));
    try {
      // « Versements à venir » ignores the window (rule 21): it has its own endpoint.
      const data = tile === 'incoming'
        ? await financeApi.getIncomingPayments({ recent: incomingRecent })
        : await financeApi.getFinanceDashboardDetail(tile, { ...params, scope: staysScope });
      if (current()) setDetail({ key: detailKey, data, loading: false, error: false });
    } catch {
      if (current()) setDetail({ key: detailKey, data: null, loading: false, error: true });
    }
  }, [tile, paramsKey, staysScope, incomingRecent]);

  // specs/accounting/vat-optional-mode.md rule 35 — the franchise card, whatever the window; a failed read hides it.
  // `undefined` until the first read has settled: the page waits for it, so the card never pops in late.
  const [franchise, setFranchise] = useState(undefined);
  const loadFranchise = useCallback(async () => {
    try { setFranchise(await financeApi.getVatFranchise()); } catch { setFranchise(null); }
  }, []);
  useEffect(() => { loadFranchise(); }, [loadFranchise]);

  useEffect(() => { loadDashboard(); }, [loadDashboard]);
  useEffect(() => { loadDetail(); }, [loadDetail]);

  const [paceRefresh, setPaceRefresh] = useState(0);
  // « Vente hors séjour » (specs/pricing/pricing-components.md rule 53): the counter dialog and the day's list it refreshes.
  const phone = useMediaQuery(useTheme().breakpoints.down('sm'));
  const [saleOpen, setSaleOpen] = useState(false);
  const [salesReload, setSalesReload] = useState(0);
  const refreshAll = async () => {
    setPaceRefresh((n) => n + 1);
    await Promise.all([loadDashboard(), loadDetail(), loadFranchise()]);
  };

  const openTile = (key) => {
    setDetail({ key: null, data: null, loading: false, error: false });
    setTile((current) => (current === key ? null : key));
  };

  const [paymentError, setPaymentError] = useState(null);
  // Rule 38 — « Marquer payé » on a late row ticks exactly the elements its chips list.
  // A late installment has no payment flag: it is recorded through its own endpoint.
  const handleSettleOverdue = async (r) => {
    const items = r.overdueItems || [];
    const payload = Object.fromEntries(items.filter((item) => item.paidField).map((item) => [item.paidField, true]));
    const installmentIds = items.filter((item) => item.installmentId != null).map((item) => item.installmentId);
    if (Object.keys(payload).length === 0 && installmentIds.length === 0) return;
    setPaymentError(null);
    try {
      if (Object.keys(payload).length > 0) await reservationsApi.markPayment(r.id, payload);
      for (const installmentId of installmentIds) await reservationsApi.markInstallmentPaid(r.id, installmentId, {});
    } catch (e) {
      setPaymentError(e.message || 'Le paiement n\'a pas pu être enregistré.');
    }
    await refreshAll();
  };

  // A tile the loaded scope does not have (« Logements » once a plugin card is selected, its units back on the domain) closes.
  useEffect(() => {
    if (tile && dashboard && dashboard.tiles && !dashboard.tiles[tile]) setTile(null);
  }, [dashboard, tile]);

  const d = dashboard;
  const selectedProperty = d && d.propertyId ? d.properties.find((p) => p.propertyId === d.propertyId) : null;
  // Rule 12 — a plugin card selected is a scope of its own: the cards that only mean something for the logements (occupancy, booking pace, cash projection) leave the page.
  const activityCard = d && d.activityId ? d.activities.find((a) => a.id === d.activityId) : null;
  const logementOnly = d ? d.scopeKind !== 'activity' : true;
  // Review of 2026-12-07 — the detail is fetched for the requested scope while the dashboard may still show the previous one: the panel
  // draws only once both agree, and with a tile the loaded scope has.
  const requestedActivity = String(params.propertyId).startsWith('activity:');
  const scopeSettled = Boolean(d) && (d.scopeKind === 'activity') === requestedActivity;
  const logementParam = String(params.propertyId).startsWith('activity:') ? '' : params.propertyId;
  const metrics = d && d.comparison ? d.comparison.metrics : null;
  const tilePills = pillsOf(d && d.comparison, TILE_PILLS);
  const shortOf = new Map(d ? d.revenueMonths.map((m) => [m.month, m.short || m.label]) : []);
  const occupancyAll = d && d.occupancyAll;
  const showByProperty = !occupancyAll || d.occupancy.length > 1;
  const occupancyN1 = Boolean(occupancyAll) && occupancyAll.months.some((m) => m.previous != null);
  const defaultMonth = () => {
    const now = iso(new Date()).slice(0, 7);
    return d && d.months.some((m) => m.month === now) ? now : (d && d.months[0] ? d.months[0].month : now);
  };
  const onPeriodChange = (w) => {
    if (w.kind === 'fy') setParams({ period: 'fy', month: '', from: '', to: '' });
    else if (w.kind === 'month') setParams({ period: 'month', month: w.month || defaultMonth(), from: '', to: '' });
    else setParams({ period: 'custom', month: '', from: w.from, to: w.to });
  };
  const defaultCustom = () => {
    const start = new Date(); start.setDate(1);
    const end = new Date(start); end.setMonth(end.getMonth() + 1, 0);
    return { from: iso(start), to: iso(end) };
  };

  return (
    <Box>
      <PageActionBar
        title="Suivi financier"
        // On a phone the bar keeps its one icon (the shell gives it to the top bar, shell rule 23): « Vente hors séjour » is the page's own button there.
        actionsBefore={[
          ...(phone ? [] : [{ icon: <PointOfSaleIcon />, tooltip: NEW_SALE_LABEL, onClick: () => setSaleOpen(true), color: 'success' }]),
          { icon: <SyncIcon />, tooltip: 'Actualiser', onClick: refreshAll, color: 'info' },
        ]}
      />
      <Box sx={{ p: { xs: 1.5, sm: 3 }, maxWidth: 1240, mx: 'auto' }}>
        {/* Loop t2 UI2-9 — on a phone « Vente hors séjour » is one button at the top of the page, whatever the dashboard's state: drawn from the first
            frame, never moved when the dashboard arrives (the day's card then shows no button of its own). */}
        {phone && (
          <Button variant="outlined" startIcon={<PointOfSaleIcon />} onClick={() => setSaleOpen(true)} sx={{ mb: 1.5, minHeight: 44, width: '100%', textTransform: 'none' }}>
            {NEW_SALE_LABEL}
          </Button>
        )}
        {loadError && <ErrorAlert message={loadError} onRetry={loadDashboard} sx={{ mb: 2 }} />}
        {/* Rule 51 — with no dashboard to show, a refused window keeps its selector: never a dead end. */}
        {!d && (periodRefusal || loadError) && (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.25, mb: 1.75 }}>
            <PeriodSelector
              kind={params.period}
              from={periodRefusal ? params.from : params.from || defaultCustom().from}
              to={periodRefusal ? params.to : params.to || defaultCustom().to}
              months={[]}
              onChange={onPeriodChange}
              today={today}
            />
            {params.propertyId && (
              <Button size="small" variant="outlined" onClick={() => setParams({ propertyId: '' })} sx={{ textTransform: 'none', minHeight: 36, '@media (pointer: coarse)': { minHeight: 44 } }}>
                Tous les logements
              </Button>
            )}
            {/* specs/accounting/finance-dashboard-redesign.md rule 57 — an exercise the server refuses offers the current one. */}
            {loadError && loadErrorCode === 'UNKNOWN_EXERCISE' && (
              <Button size="small" variant="outlined" onClick={() => setParams({ fiscalYear: '', period: 'fy', month: '' })} sx={{ textTransform: 'none', minHeight: 36, '@media (pointer: coarse)': { minHeight: 44 } }}>
                Exercice en cours
              </Button>
            )}
          </Box>
        )}
        {(!d || franchise === undefined) && !loadError && !periodRefusal && <LoadingState label="Chargement du suivi financier…" />}
        {d && franchise !== undefined && (
          <>
            {/* Toolbar — exercise + window (rules 1-2). A filter, so it stays in the page, visible on xs. */}
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.25, mb: 1.75 }}>
              <TextField select size="small" label="Exercice" value={d.fiscalYear.key} onChange={(e) => setParams({ fiscalYear: e.target.value, period: 'fy', month: '' })} sx={{ minWidth: 190 }}>
                {d.fiscalYears.map((fy) => <MenuItem key={fy.key} value={fy.key}>{fy.label}{fy.isCurrent ? ' (en cours)' : ''}</MenuItem>)}
              </TextField>
              <PeriodSelector
                kind={d.window.kind}
                month={d.window.month || params.month}
                from={params.from || defaultCustom().from}
                to={params.to || defaultCustom().to}
                months={d.months}
                onChange={onPeriodChange}
                today={today}
              />
            </Box>

            {/* Rule 12 — the logements strip filters everything below it. */}
            <ChoiceCardStrip
              ariaLabel="Logement"
              selected={d.activityId || d.propertyId}
              onSelect={(id) => setParams({ propertyId: id })}
              items={[
                { value: null, label: d.allLabel, figure: formatCurrencyRounded(d.totalRevenue), caption: `${percent(d.totalOccupancy)} occupé` },
                ...d.properties.map((p) => ({
                  value: p.propertyId, label: p.name, color: seriesColor(p.colorIndex), figure: formatCurrencyRounded(p.revenue),
                  caption: `${percent(p.occupancy)} occupé · ${p.revenuePerNight == null ? '—' : formatCurrencyRounded(p.revenuePerNight)}/nuit`,
                })),
                // Rule 10 — the plugins' cards, after the logements, as the server wrote them.
                ...d.activities.map((a) => ({ value: a.id, label: a.name, figure: formatCurrencyRounded(a.revenue), caption: a.caption })),
              ]}
            />

            <FinanceHero
              hero={d.hero}
              showCurve={!d.cashProjection}
              showHt={d.showHt}
              windowLabel={d.window.label}
              asOf={d.window.asOf < d.window.to ? d.window.asOf : null}
              propertyName={selectedProperty ? selectedProperty.name : (activityCard ? activityCard.name : null)}
              fiscalYearLabel={d.fiscalYear.label}
              format={FORMAT}
              comparisons={pillsOf(d.comparison, HERO_PILLS)}
              definitions={metrics ? HERO_DEFINITIONS : undefined}
            />
            {/* Rule 17 — one notice says why the pills read « — vs N-1 », or on how much they compare. */}
            <NoComparisonNotice text={d.comparison && d.comparison.notice} sx={{ mt: -0.75, mb: 2 }} />

            <VatFranchiseCard data={franchise} onOpen={navigate} />

            {d.insights.length > 0 && (
              // Rule 43 — as many columns as 210 px allow (4 / 2 / 1 at 1280 / 900 / 390), never a text cut.
              <Box data-testid="finance-insights" sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))', gap: 2, mb: 2 }}>
                {d.insights.map((i) => (
                  <Box key={i.key} sx={{ minWidth: 0 }}>
                    <InsightCard
                      tone={i.tone}
                      title={i.title}
                      text={i.text}
                      actionLabel={i.action ? i.action.label : undefined}
                      onAction={i.action ? () => { setStaysScope(i.action.scope); setDetail({ key: null, data: null, loading: false, error: false }); setTile(i.action.tile); } : undefined}
                    />
                  </Box>
                ))}
              </Box>
            )}

            {/* Rule 13 — the tiles, two per row on a phone, four from md, one row from xl (specs/accounting/finance-channels-and-stays.md rule 6); the open one shows its table just below. */}
            <Grid container spacing={1.5}>
              {TILES.filter((t) => d.tiles[t.key]).map((t) => {
                const [value, caption] = t.read(d.tiles[t.key]);
                return (
                  <Grid key={t.key} size={{ xs: 6, md: 3, xl: 'grow' }}>
                    <SelectableTile
                      label={typeof t.label === 'function' ? t.label(d.tiles[t.key]) : t.label}
                      value={value}
                      caption={caption}
                      dotColor={t.dot}
                      valueColor={t.alert && t.alert(d.tiles[t.key]) ? 'error.main' : undefined}
                      selected={tile === t.key}
                      onClick={() => openTile(t.key)}
                      controls={DETAIL_ID}
                      info={metrics ? TILE_DEFINITIONS[t.key] : undefined}
                      comparison={tilePills[t.key]}
                    />
                  </Grid>
                );
              })}
            </Grid>
            {paymentError && <ErrorAlert message={paymentError} sx={{ mt: 1.5 }} />}
            {tile && scopeSettled && d.tiles[tile] ? (
              <FinanceDetailPanel
                id={DETAIL_ID}
                tile={tile}
                data={detail.key === detailKey ? detail.data : null}
                loading={detail.key === detailKey ? detail.loading : true}
                error={detail.key === detailKey && detail.error}
                onRetry={loadDetail}
                windowLabel={d.window.label}
                staysScope={staysScope}
                onStaysScopeChange={setStaysScope}
                incomingRecent={incomingRecent}
                onIncomingRecentChange={setIncomingRecent}
                activity={requestedActivity}
                onClose={() => setTile(null)}
                onOpenReservation={(id) => navigate(`/reservations/${id}`)}
                onOpenLink={(path) => navigate(path)}
                onSettleOverdue={handleSettleOverdue}
                onSelectProperty={(id) => setParams({ propertyId: id })}
              />
            ) : (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, mb: 2 }}>
                Une tuile ouvre le tableau correspondant.
              </Typography>
            )}

            {/* specs/planning/mobile-dashboard-exercise-cash.md rule 18 — right under the tiles and their open table. */}
            {d.cashProjection && <Card sx={{ mt: 2 }} data-testid="cash-projection-card">
              <CardContent>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="sectionHeader">Trésorerie de l'exercice</Typography>
                  {metrics && <DefinitionButton label="Trésorerie de l'exercice" definition={CASH_PROJECTION_DEFINITION} />}
                </Box>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                  Argent reçu jusqu'à aujourd'hui, puis argent attendu à la date de chaque échéance · montants nets de commissions
                </Typography>
                <CashProjectionChart projection={d.cashProjection} formatAmount={formatCurrencyRounded} previousYear={d.fiscalYear.previousLabel} />
              </CardContent>
            </Card>}

            {/* specs/accounting/finance-channels-and-stays.md rule 10 — revenue, then occupancy, each at the full width: no blank beside a card. */}
            <Grid container spacing={2} sx={{ mt: 0.5, alignItems: 'flex-start' }}>
              <Grid size={12}>
                <Card sx={{ height: '100%' }}>
                  <CardContent>
                    {/* The title never breaks: on a half-width card the switch wraps under it instead. */}
                    <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, flexWrap: 'wrap', alignItems: { xs: 'stretch', sm: 'center' }, justifyContent: 'space-between', gap: 1 }}>
                      <Typography variant="sectionHeader" sx={{ whiteSpace: 'nowrap' }}>Revenu par mois</Typography>
                      <SegmentedSelect label="Mois de rattachement du revenu" options={REVENUE_BY_OPTIONS} value={revenueBy} onChange={setRevenueBy} />
                    </Box>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                      Exercice {d.fiscalYear.label} · {REVENUE_BY_CAPTIONS[revenueBy]}{d.window.kind !== 'fy' ? ' · la période choisie est surlignée' : ''}
                    </Typography>
                    <MonthlyRevenueChart
                      months={revenueBy === 'sejour' ? d.revenueMonthsByNight : d.revenueMonths}
                      mode={revenueBy === 'sejour' ? 'nights' : 'cash'}
                      highlightWindow={d.window.kind !== 'fy'}
                      previousYear={d.fiscalYear.previousLabel}
                      formatAmount={formatCurrencyRounded}
                    />
                  </CardContent>
                </Card>
              </Grid>
              {logementOnly && <Grid size={12}>
                <Card sx={{ height: '100%' }}>
                  <CardContent>
                    <Typography variant="sectionHeader">Taux d'occupation</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                      {occupancyAll
                        ? `Nuits vendues ÷ nuits ouvertes, par mois · ${selectedProperty ? selectedProperty.name : 'tous les logements'}`
                        : 'Nuits vendues ÷ nuits ouvrables, par mois · une couleur par logement'}
                    </Typography>
                    {/* Rule 18 — the scope's occupancy, last year dashed where it compares. */}
                    {occupancyAll && (
                      <TrendChart
                        /* Rule 28 — the name says « et N-1 » only when last year's series is drawn. */
                        ariaLabel={`Taux d'occupation par mois, ${d.fiscalYear.label}${occupancyN1 ? ` et ${d.fiscalYear.previousLabel}` : ''}`}
                        categoryHeader="Mois"
                        /* Rule 29 — rates: the copied data reads « 14,6 » under « 2026 (%) », as the table shows. */
                        ratio
                        formatValue={rateOneDecimal}
                        formatAxis={percentAxis}
                        yDomain={[0, 1]}
                        categories={occupancyAll.months.map((m) => ({ key: m.month, label: shortOf.get(m.month) || m.label }))}
                        series={[
                          { key: 'current', name: d.fiscalYear.label, values: occupancyAll.months.map((m) => m.current), area: true, ...(selectedProperty ? { color: seriesColor(selectedProperty.colorIndex) } : {}) },
                          ...(occupancyN1
                            ? [{ key: 'previous', name: d.fiscalYear.previousLabel, values: occupancyAll.months.map((m) => m.previous), dashed: true }]
                            : []),
                        ]}
                      />
                    )}
                    {occupancyAll && showByProperty && (
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2, mb: 1 }}>Par logement</Typography>
                    )}
                    {showByProperty && <SmallMultiplesLineChart
                      currentLabel={d.fiscalYear.label}
                      previousLabel={d.fiscalYear.previousLabel}
                      formatValue={percent}
                      series={d.occupancy.map((o) => ({
                        key: String(o.propertyId),
                        title: o.name,
                        color: seriesColor(o.colorIndex),
                        caption: o.average == null ? '—' : `moy. ${percent(o.average)}`,
                        points: o.months.map((m) => ({ key: m.month, tick: m.initial, label: m.label, current: m.current, previous: m.previous })),
                      }))}
                    />}
                  </CardContent>
                </Card>
              </Grid>}
              {logementOnly && <Grid size={12}>
                <BookingPaceCard propertyId={logementParam} refreshKey={paceRefresh} horizon={paceHorizon} onHorizonChange={setPaceHorizon} onOpenReservation={(id) => navigate(`/reservations/${id}`)} />
              </Grid>}
              <Grid size={12}>
                <StandaloneSalesTodayCard refreshKey={paceRefresh} reloadKey={salesReload} onNewSale={phone ? undefined : () => setSaleOpen(true)} />
              </Grid>
              <Grid size={12}>
                <FinanceDataChecksCard fiscalYear={d.fiscalYear.key} propertyId={logementParam} refreshKey={paceRefresh} />
              </Grid>
            </Grid>
          </>
        )}
      </Box>
      <StandaloneSaleDialog open={saleOpen} onClose={() => setSaleOpen(false)} onSold={() => setSalesReload((n) => n + 1)} />
    </Box>
  );
}
