// « Plateformes par mois » (specs/accounting/platform-monthly-nights-and-revenue.md §6). Renders
// `/finance/platforms-monthly`: the nights and the net amount sold by each platform in each month of an
// exercise, against the previous one — a ranking by exercise, one monthly chart and the months × platforms
// table. Every figure, share, rank, change and series is the server's; the local state is the URL
// (exercise + logement), the measure switch and the number of exercises ranked.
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
import useLatestRequest from '../hooks/useLatestRequest';
import { longExercise, shortExercise } from '../utils/platformMonthlyFormat';
import { PLATFORM_MONTHLY_TEXT as T, MEASURES } from '../constants/platformMonthly';
import api from '../api';

const TOOLBAR_SX = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.25, mb: 1.75 };
const SELECT_SX = { minWidth: 190, flex: { xs: '1 1 100%', sm: '0 0 auto' } };

export default function PlatformMonthlyPage() {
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
  const [loadError, setLoadError] = useState(null);
  const [measure, setMeasure] = useState('nights');
  const [shown, setShown] = useState('2');
  const begin = useLatestRequest();

  const load = useCallback(async () => {
    const current = begin();
    setLoadError(null);
    try {
      const answer = await api.getPlatformsMonthly({ exercice, logement, rang: shown });
      if (current()) setData(answer);
    } catch (err) {
      if (current()) { setData(null); setLoadError((err && err.error) || T.loadError); }
    }
  }, [exercice, logement, shown, begin]);
  useEffect(() => { load(); }, [load]);

  const measureLabel = measure === 'net' ? 'Montant net' : 'Nuits';
  return (
    <Box>
      <PageActionBar
        title={T.title}
        actionsBefore={[{ icon: <SyncIcon />, tooltip: T.refresh, onClick: load, color: 'info' }]}
      />
      <Box sx={{ p: { xs: 1.5, sm: 3 }, maxWidth: 1240, mx: 'auto' }}>
        {loadError && <ErrorAlert message={loadError} onRetry={load} sx={{ mb: 2 }} />}
        {!data && loadError && (
          <Box sx={TOOLBAR_SX}>
            {(exercice || logement) && (
              <Button size="small" variant="outlined" onClick={() => setParams({ exercice: '', logement: '' })} sx={{ textTransform: 'none', minHeight: 44 }}>
                {T.allProperties}
              </Button>
            )}
          </Box>
        )}
        {!data && !loadError && <LoadingState label={T.loading} />}
        {data && (
          <>
            <Box sx={TOOLBAR_SX}>
              <TextField select size="small" label={T.exerciseLabel} value={data.exercise.key} onChange={(e) => setParams({ exercice: e.target.value })} sx={{ minWidth: 190, flex: { xs: '1 1 100%', sm: '0 0 auto' } }}>
                {data.exercises.map((fy) => <MenuItem key={fy.key} value={fy.key}>{longExercise(fy.label)}{fy.isCurrent ? ` (${T.inProgress})` : ''}</MenuItem>)}
              </TextField>
              <TextField
                select
                size="small"
                label={T.propertyLabel}
                value={data.propertyId == null ? '' : data.propertyId}
                onChange={(e) => setParams({ logement: e.target.value })}
                sx={SELECT_SX}
                // displayEmpty: the empty choice text is always shown, so the title stays raised.
                slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
              >
                <MenuItem value="">{T.allProperties}</MenuItem>
                {data.properties.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
              </TextField>
              <SegmentedSelect label={T.measureLabel} options={MEASURES} value={measure} onChange={setMeasure} />
            </Box>
            {data.empty ? (
              <Panel>
                <EmptyState icon={<EventBusyOutlinedIcon />} message={T.empty} py={3} />
              </Panel>
            ) : (
              <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'minmax(0, 1fr)' }}>
                <PlatformRanking ranking={data.ranking} measure={measure} shown={shown} onShown={setShown} />
                <Panel label={T.monthlyPanel}>
                  <PlatformMonthlyChart
                    channels={data.channels}
                    months={data.months}
                    measure={measure}
                    label={`${measureLabel} par mois et par plateforme, ${longExercise(data.exercise.label)}, avec ${longExercise(data.previousExercise.label)} en pointillé. Les chiffres sont dans le tableau « ${T.tablePanel} ».`}
                    previousLabel={longExercise(data.previousExercise.label)}
                  />
                  <NoComparisonNotice text={data.notice} />
                </Panel>
                <Panel label={T.tablePanel}>
                  <PlatformMonthlyTable
                    channels={data.channels}
                    months={data.months}
                    measure={measure}
                    previousLabel={shortExercise(data.previousExercise.label)}
                  />
                  <Typography variant="caption" component="p" color="text.secondary" sx={{ mt: 1, mb: 0 }}>
                    Sous chaque valeur, la part de la plateforme dans le mois. Nuits comptées dans le mois où elles sont dormies ; montant net hors taxe de séjour, réparti au prorata des nuits ; mois à venir comparés à l'an dernier à la même date. Touchez une case pour son détail.
                  </Typography>
                </Panel>
              </Box>
            )}
          </>
        )}
      </Box>
    </Box>
  );
}
