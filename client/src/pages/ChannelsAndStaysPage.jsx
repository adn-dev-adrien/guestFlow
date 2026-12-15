// « Canaux et séjours » (specs/accounting/finance-channels-and-stays.md; the former « Plateformes par mois » and « Profil des
// séjours » pages). Renders `/finance/platforms-monthly` and `/finance/stay-profile`: the nights, stays, net amount and
// average basket of each channel in each month of an exercise, against the previous one — a ranking by exercise, one
// monthly chart, the months × channels table — then the split of the exercise's stays (length, lead time, price band).
// Every figure, share, rank, change and series is the server's; the local state is the URL (exercise + logement), the
// measure switch and the number of exercises ranked.
import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Box, Button, MenuItem, TextField, Typography,
} from '@mui/material';
import SyncIcon from '@mui/icons-material/Sync';
import EventBusyOutlinedIcon from '@mui/icons-material/EventBusyOutlined';
import PageActionBar from '../components/PageActionBar';
import LoadingState from '../components/LoadingState';
import ErrorAlert from '../components/ErrorAlert';
import EmptyState from '../components/EmptyState';
import Panel from '../components/Panel';
import SegmentedSelect from '../components/SegmentedSelect';
import NoComparisonNotice from '../components/NoComparisonNotice';
import PlatformRanking from '../components/PlatformRanking';
import PlatformMonthlyChart from '../components/PlatformMonthlyChart';
import PlatformMonthlyTable from '../components/PlatformMonthlyTable';
import StayBreakdownCard from '../components/StayBreakdownCard';
import useLatestRequest from '../hooks/useLatestRequest';
import { longExercise, shortExercise } from '../utils/platformMonthlyFormat';
import { PLATFORM_MONTHLY_TEXT as T, MEASURES } from '../constants/platformMonthly';
import { financeApi } from '../services/financeApi';

const TOOLBAR_SX = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.25, mb: 1.75 };
const SELECT_SX = { minWidth: 190, flex: { xs: '1 1 100%', sm: '0 0 auto' } };

export default function ChannelsAndStaysPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const exercice = searchParams.get('exercice') || '';
  const logement = searchParams.get('logement') || '';
  const setParams = (next) => {
    const out = new URLSearchParams(searchParams);
    Object.entries(next).forEach(([k, v]) => {
      if (v == null || v === '') out.delete(k);
      else out.set(k, String(v));
    });
    setSearchParams(out, { replace: true });
  };

  const [data, setData] = useState(null);
  const [breakdown, setBreakdown] = useState(null);
  // What the toolbar needs, kept across reloads and refusals so the selectors never vanish (spec §6).
  const [shell, setShell] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [measure, setMeasure] = useState('nights');
  const [shown, setShown] = useState('2');
  const begin = useLatestRequest();

  const load = useCallback(async () => {
    const current = begin();
    setLoadError(null);
    setLoading(true);
    try {
      const [answer, split] = await Promise.all([
        financeApi.getPlatformsMonthly({ exercice, logement, rang: shown }),
        financeApi.getFinanceStayProfile({ fiscalYear: exercice, propertyId: logement }),
      ]);
      if (current()) {
        setData(answer);
        setBreakdown(split);
        setShell({ exerciseKey: answer.exercise.key, exercises: answer.exercises, propertyId: answer.propertyId, properties: answer.properties });
      }
    } catch (err) {
      if (current()) { setData(null); setBreakdown(null); setLoadError((err && err.error) || T.loadError); }
    } finally {
      if (current()) setLoading(false);
    }
  }, [exercice, logement, shown, begin]);
  useEffect(() => { load(); }, [load]);

  const measureLabel = MEASURES.find((m) => m.value === measure).label;
  return (
    <Box>
      <PageActionBar
        title={T.title}
        actionsBefore={[{ icon: <SyncIcon />, tooltip: T.refresh, onClick: load, color: 'info' }]}
      />
      <Box sx={{ p: { xs: 1.5, sm: 3 }, maxWidth: 1240, mx: 'auto' }}>
        {!shell && !loadError && <LoadingState label={T.loading} />}
        {!shell && loadError && (
          <Box sx={TOOLBAR_SX}>
            {(exercice || logement) && (
              <Button size="small" variant="outlined" onClick={() => setParams({ exercice: '', logement: '' })} sx={{ textTransform: 'none', minHeight: 44 }}>
                {T.allProperties}
              </Button>
            )}
          </Box>
        )}
        {shell && (
          <Box sx={TOOLBAR_SX}>
            <TextField select size="small" label={T.exerciseLabel} value={shell.exerciseKey} onChange={(e) => setParams({ exercice: e.target.value })} sx={SELECT_SX}>
              {shell.exercises.map((fy) => <MenuItem key={fy.key} value={fy.key}>{longExercise(fy.label)}{fy.isCurrent ? ` (${T.inProgress})` : ''}</MenuItem>)}
            </TextField>
            <TextField
              select
              size="small"
              label={T.propertyLabel}
              value={shell.propertyId == null ? '' : shell.propertyId}
              onChange={(e) => setParams({ logement: e.target.value })}
              sx={SELECT_SX}
              // displayEmpty: the empty choice text is always shown, so the title stays raised.
              slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
            >
              <MenuItem value="">{T.allProperties}</MenuItem>
              {shell.properties.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
            </TextField>
            <SegmentedSelect label={T.measureLabel} options={MEASURES} value={measure} onChange={setMeasure} maxSegments={4} />
          </Box>
        )}
        {loadError && <ErrorAlert message={loadError} onRetry={load} sx={{ mb: 2 }} />}
        {shell && !data && !loadError && (
          <Box sx={{ display: 'grid', gap: 2 }}>
            <Panel label={T.rankingPanel}><LoadingState variant="skeleton" rows={4} /></Panel>
            <Panel label={T.monthlyPanel}><LoadingState variant="skeleton" rows={3} /></Panel>
            <Panel label={T.tablePanel}><LoadingState variant="skeleton" rows={5} /></Panel>
            <StayBreakdownCard data={null} loading />
          </Box>
        )}
        {data && (data.empty && !loading ? (
          <Panel>
            <EmptyState icon={<EventBusyOutlinedIcon />} message={T.empty} py={3} />
          </Panel>
        ) : (
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'minmax(0, 1fr)' }} aria-busy={loading}>
            <PlatformRanking ranking={data.ranking} measure={measure} shown={shown} onShown={setShown} loading={loading} />
            <Panel label={T.monthlyPanel}>
              {loading ? <LoadingState variant="skeleton" rows={3} /> : (
                <>
                  <PlatformMonthlyChart
                    channels={data.channels}
                    months={data.months}
                    measure={measure}
                    label={`${measureLabel} par mois et par canal, ${longExercise(data.exercise.label)}, avec ${longExercise(data.previousExercise.label)} en pointillé. Les chiffres sont dans le tableau « ${T.tablePanel} ».`}
                    previousLabel={longExercise(data.previousExercise.label)}
                  />
                  <NoComparisonNotice text={data.comparison.notice} />
                </>
              )}
            </Panel>
            <Panel label={T.tablePanel}>
              {loading ? <LoadingState variant="skeleton" rows={5} /> : (
                <>
                  <PlatformMonthlyTable
                    channels={data.channels}
                    months={data.months}
                    measure={measure}
                    previousLabel={shortExercise(data.previousExercise.label)}
                  />
                  <Typography variant="caption" component="p" color="text.secondary" sx={{ mt: 1, mb: 0 }}>{T.tableNote}</Typography>
                </>
              )}
            </Panel>
            <StayBreakdownCard data={breakdown} loading={loading} />
          </Box>
        ))}
      </Box>
    </Box>
  );
}
