/**
 * PlatformMonthlyTable — « Détail par mois » of « Canaux et séjours »
 * (specs/accounting/platform-monthly-nights-and-revenue.md rules 18-19, measures of specs/accounting/finance-channels-and-stays.md rule 13): months as rows × platforms as columns in the
 * server's order, each cell the value in the measure with the platform's share of the month under it; then
 * the month's total, the previous exercise's same month and the change. A month not yet over reads
 * « à venir ». No total row (the ranking carries the exercise's totals, rule 14). A cell opens its detail
 * (one at a time, the cell marked open): on md+ under the table, on a phone inside the month's card under
 * the tapped line — the detail shows only what the cell does not; it takes the focus when it opens, Escape
 * closes it and gives the focus back to its cell. A cell at 0 reads « — » with no share line, and a phone card
 * lists only the platforms with a value that month. Every figure, share and change is the
 * server's. Feature-local: the months × platforms matrix exists nowhere else.
 *
 * Props:
 *   channels:      Array<{ key, label, color }>
 *   months:        server months (`cells`, `total`, `previousLabel`, `over`, `comparable`)
 *   measure:       'nights' | 'stays' | 'net' | 'basket'
 *   previousLabel: string   header of the previous exercise's column (« 2025-26 »)
 */
import React, { useEffect, useRef, useState } from 'react';
import {
  Box, ButtonBase, TableCell, TableRow, Typography, useMediaQuery,
} from '@mui/material';
import { useTheme } from '@mui/material/styles';
import ResponsiveTable from './ResponsiveTable';
import YearOverYearBadge from './YearOverYearBadge';
import { formatMeasure, formatShare, formatRate } from '../utils/platformMonthlyFormat';
import { PLATFORM_MONTHLY_TEXT as T } from '../constants/platformMonthly';

const NUM_SX = { fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' };
// Every cell of a month's row reads from its top line: the figures of the cells (padded as their buttons) and the dashes line up.
const TOP_ALIGNED = { '& > td, & > th': { verticalAlign: 'top' }, '& > th, & > td:nth-last-of-type(-n+3)': { pt: 1.5 } };

const detailIdOf = (month, key) => `pm-detail-${month}-${String(key).replace(/[^a-z0-9]/gi, '-')}`;

const changeOf = (total, measure) => (total.change ? total.change[measure].change : null);
// A cell with no value in the measure: 0 night / stay / euro, or no basket (no stay).
const hasValue = (cell, measure) => cell[measure] != null && cell[measure] !== 0;
const EMPTY_LABELS = { nights: T.noNights, stays: T.noStays, net: T.noAmount, basket: T.noBasket };
const MEASURE_LABELS = { nights: T.nights, stays: T.staysCount, net: T.netAmount, basket: T.basket };
const OTHER_MEASURES = ['nights', 'stays', 'net', 'basket'];

function Delta({ change, unit }) {
  return change == null ? <Box component="span" color="text.secondary">—</Box> : <YearOverYearBadge change={change} unit={unit} showEmpty />;
}

function Row({ label, value, delta, unit }) {
  return (
    <Box sx={{ display: 'contents' }}>
      <Typography component="dt" variant="body2" color="text.secondary">{label}</Typography>
      <Typography component="dd" variant="body2" sx={{ m: 0, textAlign: 'right', ...NUM_SX }}>{value}</Typography>
      <Box component="dd" sx={{ m: 0, textAlign: 'right' }}>{delta === undefined ? null : <Delta change={delta} unit={unit} />}</Box>
    </Box>
  );
}

/** What the open cell does not show: the other measure, gross, commission, net per night, then last year's same month. */
export function CellDetail({ month, channel, measure, onClose }) {
  const cell = month.cells[channel.key];
  const prev = cell.previous;
  const { change } = cell;
  const heading = useRef(null);
  useEffect(() => { if (heading.current) heading.current.focus(); }, []);
  return (
    <Box
      id={detailIdOf(month.month, channel.key)}
      data-testid="cell-detail"
      role="region"
      aria-label={`${channel.label} · ${month.label}`}
      onKeyDown={(e) => { if (e.key === 'Escape' && onClose) { e.stopPropagation(); onClose(); } }}
      sx={{ mt: 1.5, p: 1.5, bgcolor: 'action.hover', borderRadius: 1 }}
    >
      <Typography ref={heading} tabIndex={-1} variant="subsectionHeader" component="h4" sx={{ mb: 1, outline: 'none' }}>{channel.label} · {month.label}</Typography>
      <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto auto', columnGap: 1.5, rowGap: 0.5, alignItems: 'center' }}>
        {OTHER_MEASURES.filter((other) => other !== measure).map((other) => (
          <Row key={other} label={MEASURE_LABELS[other]} value={formatMeasure(other, cell[other], { cents: true })} />
        ))}
        <Row label={T.grossPaid} value={formatMeasure('net', cell.gross, { cents: true })} />
        <Row label={T.commission} value={formatMeasure('net', cell.commission, { cents: true })} delta={undefined} />
        {cell.commissionRate != null && (
          <Typography component="dd" variant="body2" color="text.secondary" sx={{ m: 0, gridColumn: '1 / -1', textAlign: 'right' }}>
            {T.commissionRate} {formatRate(cell.commissionRate)}
          </Typography>
        )}
        {cell.netPerNight != null && <Row label={T.netPerNight} value={formatMeasure('net', cell.netPerNight, { cents: true })} />}
      </Box>
      {!prev ? (
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>Pas de {month.previousLabel} à comparer.</Typography>
      ) : (
        <>
          <Typography variant="subsectionHeader" component="h5" sx={{ mt: 1.5, mb: 0.75 }}>
            Face à {month.previousLabel}
          </Typography>
          <Box component="dl" sx={{ m: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto auto', columnGap: 1.5, rowGap: 0.5, alignItems: 'center' }}>
            <Row label={T.nights} value={formatMeasure('nights', prev.nights)} delta={change ? change.nights.change : undefined} />
            <Row label={T.staysCount} value={formatMeasure('stays', prev.stays)} delta={change ? change.stays.change : undefined} />
            <Row label={T.netAmount} value={formatMeasure('net', prev.net, { cents: true })} delta={change ? change.net.change : undefined} />
            <Row label={T.basket} value={formatMeasure('basket', prev.basket, { cents: true })} delta={change ? change.basket.change : undefined} />
            <Row label={T.shareOfMonthNights} value={formatRate(prev.share.nights)} delta={change ? change.points.shareNights : undefined} unit="points" />
            <Row label={T.shareOfMonthNet} value={formatRate(prev.share.net)} delta={change ? change.points.shareNet : undefined} unit="points" />
            <Row label={T.commissionRate} value={formatRate(prev.commissionRate)} delta={change ? change.points.commissionRate : undefined} unit="points" />
          </Box>
        </>
      )}
    </Box>
  );
}

function CellButton({ month, channel, measure, open, onToggle, card, buttonRef }) {
  const cell = month.cells[channel.key];
  const empty = !hasValue(cell, measure);
  const value = empty ? '—' : formatMeasure(measure, cell[measure]);
  const shared = measure !== 'basket';
  const share = shared ? formatShare(cell.share[measure]) : null;
  return (
    <ButtonBase
      ref={buttonRef}
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={open ? detailIdOf(month.month, channel.key) : undefined}
      aria-label={empty ? `${channel.label}, ${month.label} : ${EMPTY_LABELS[measure]}. ${T.openDetail}` : `${channel.label}, ${month.label} : ${value}${shared ? `, ${share} du mois` : ''}. ${T.openDetail}`}
      data-testid={`cell-${month.month}-${channel.key}`}
      sx={{
        width: card ? '100%' : 'auto',
        minHeight: 44,
        minWidth: 44,
        px: 1,
        borderRadius: 1,
        justifyContent: card ? 'space-between' : 'flex-end',
        // specs/accounting/finance-channels-and-stays.md rule 17 — the value (or its dash) sits on the cell's top line, its share under it.
        alignItems: card ? 'center' : 'flex-start',
        py: card ? 0 : 1,
        textAlign: 'right',
        bgcolor: open ? 'action.selected' : 'transparent',
        '&:hover': { bgcolor: 'action.hover' },
      }}
    >
      {card && (
        <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
          <Box component="span" aria-hidden="true" sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: channel.color }} />{channel.label}
        </Box>
      )}
      <Box component="span" sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', ...NUM_SX }}>
        <span>{value}</span>
        {!empty && shared && <Typography component="small" variant="caption" color="text.secondary">{share}</Typography>}
      </Box>
    </ButtonBase>
  );
}

export default function PlatformMonthlyTable({ channels, months, measure, previousLabel }) {
  const theme = useTheme();
  const isXs = useMediaQuery(theme.breakpoints.down('sm'));
  const [open, setOpen] = useState(null);
  const toggle = (month, key) => setOpen((cur) => (cur && cur.month === month && cur.key === key ? null : { month, key }));
  const isOpen = (month, key) => Boolean(open && open.month === month && open.key === key);
  const buttons = useRef({});
  const refOf = (month, key) => (node) => { buttons.current[`${month}|${key}`] = node; };
  const close = () => {
    const last = open;
    setOpen(null);
    const node = last && buttons.current[`${last.month}|${last.key}`];
    if (node) node.focus();
  };
  const openMonth = open && months.find((m) => m.month === open.month);
  const openChannel = open && channels.find((c) => c.key === open.key);
  const stickyMonth = { position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 };
  const soon = (m) => (m.over ? null : <Box component="span" sx={{ display: 'block', fontSize: 11, fontWeight: 600, color: 'warning.main' }}>{m.current ? T.inProgress : T.soon}</Box>);

  const head = (
    <TableRow>
      <TableCell scope="col" sx={stickyMonth}>{T.month}</TableCell>
      {channels.map((ch) => (
        // A long channel name wraps in its header so the table fits its card (specs/accounting/finance-channels-and-stays.md rule 17).
        <TableCell key={ch.key} scope="col" align="right" sx={{ verticalAlign: 'bottom' }}>
          <Box component="span" aria-hidden="true" sx={{ display: 'inline-block', width: 8, height: 8, borderRadius: '50%', bgcolor: ch.color, mr: 0.75 }} />{ch.label}
        </TableCell>
      ))}
      <TableCell scope="col" align="right">{T.total}</TableCell>
      <TableCell scope="col" align="right">{previousLabel}</TableCell>
      <TableCell scope="col" align="right">{T.change}</TableCell>
    </TableRow>
  );

  return (
    <Box>
      <ResponsiveTable
        items={months}
        getKey={(m) => m.month}
        head={head}
        minWidth={400 + channels.length * 80}
        renderRow={(m) => (
          <TableRow key={m.month} data-testid={`month-row-${m.month}`} sx={TOP_ALIGNED}>
            <TableCell component="th" scope="row" sx={{ ...stickyMonth, whiteSpace: 'nowrap' }}>{m.label}{soon(m)}</TableCell>
            {channels.map((ch) => (
              <TableCell key={ch.key} align="right" sx={{ p: 0.5 }}>
                <CellButton month={m} channel={ch} measure={measure} open={isOpen(m.month, ch.key)} onToggle={() => toggle(m.month, ch.key)} buttonRef={refOf(m.month, ch.key)} />
              </TableCell>
            ))}
            <TableCell align="right" sx={{ fontWeight: 600, ...NUM_SX }}>{formatMeasure(measure, m.total[measure])}</TableCell>
            <TableCell align="right" sx={{ color: 'text.secondary', ...NUM_SX }}>{m.total.previous ? formatMeasure(measure, m.total.previous[measure]) : '—'}</TableCell>
            <TableCell align="right"><Delta change={changeOf(m.total, measure)} /></TableCell>
          </TableRow>
        )}
        renderMobileCard={(m) => (
          <Box data-testid={`month-card-${m.month}`}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, mb: 0.5 }}>
              <Typography component="h4" variant="subsectionHeader">{m.label}{soon(m)}</Typography>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, ...NUM_SX }}>
                <b>{formatMeasure(measure, m.total[measure])}</b>
                {changeOf(m.total, measure) != null && <Delta change={changeOf(m.total, measure)} />}
              </Box>
            </Box>
            {channels.filter((ch) => hasValue(m.cells[ch.key], measure)).map((ch) => (
              <React.Fragment key={ch.key}>
                <CellButton card month={m} channel={ch} measure={measure} open={isOpen(m.month, ch.key)} onToggle={() => toggle(m.month, ch.key)} buttonRef={refOf(m.month, ch.key)} />
                {isOpen(m.month, ch.key) && <CellDetail month={m} channel={ch} measure={measure} onClose={close} />}
              </React.Fragment>
            ))}
            {channels.every((ch) => !hasValue(m.cells[ch.key], measure)) && (
              <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>{EMPTY_LABELS[measure]}</Typography>
            )}
          </Box>
        )}
      />
      {!isXs && openMonth && openChannel && (
        <CellDetail key={`${open.month}|${open.key}`} month={openMonth} channel={openChannel} measure={measure} onClose={close} />
      )}
    </Box>
  );
}
