/**
 * OptionDayCard — option-driven planning lines for a given day (specs/options/option-planning-card.md §3.3 + §6), one
 * `PlanningLine` per selected occurrence (specs/planning/planning-two-views.md rules 9, 10): the time, the option, a grey line
 * (property · guest · party), the « préparé » tick. The breakfast carries its morning headcount, its drinks and food in the
 * folded detail (specs/options/breakfast-option-planning-card.md); the covers actually sold are a badge, so the cook reads
 * the plates to prepare, not the size of the party (specs/options/card-option-served-persons.md rule 18).
 *
 * Returns `null` when `data` is missing or carries no items.
 *
 * Props:
 *   data — { items: [{ reservationId, optionId, title, clientName, propertyName, date, time, done,
 *            adults?, children?, teens?, babies?,          // the party
 *            servedPersons?,                               // covers actually sold, when < the party
 *            breakfastPersons?, coffee?, tea?, chocolate?, milk?, pastries?, cereals?, bread?, note? }] }
 *   onItemClick   — `(reservationId, item) => void`. Opens the fiche (option, resource) or the preparation popup (breakfast);
 *                   from the folded detail when there is one, else from the line itself.
 *   onToggleDone  — `(item, nextDone) => void`. Fired when the tick is pressed.
 *   theme         — 'option' (default) | 'breakfast' | 'resource': the pictogram and its tint.
 */
import React from 'react';
import { Box, Button } from '@mui/material';
import EventNoteIcon from '@mui/icons-material/EventNote';
import BakeryDiningIcon from '@mui/icons-material/BakeryDining';
import HotTubIcon from '@mui/icons-material/HotTub';
import PlanningLine, { LineDetails } from './PlanningLine';
import { partyLabel } from '../utils/stayLine';
import { OPTION_COPY } from '../constants/planningCopy';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';

const THEMES = {
  option: { tone: 'info', Icon: EventNoteIcon },
  breakfast: { tone: 'warning', Icon: BakeryDiningIcon },
  resource: { tone: 'warning', Icon: HotTubIcon },
};

const plural = (n, one, many) => (n > 1 ? many : one);
// Bread counts in baguettes with half steps — French comma display (« 1,5 »).
const display = (n) => (Number.isInteger(n) ? String(n) : String(n).replace('.', ','));

function amounts(item, fields) {
  return fields.map(([key, label]) => [label, Number(item[key]) || 0]).filter(([, n]) => n > 0).map(([label, n]) => `${label} ${display(n)}`).join(', ');
}

function OccurrenceLine({ item, onItemClick, onToggleDone, theme, breakfast }) {
  const done = Boolean(item.done);
  const served = Number(item.servedPersons) > 0 ? Math.floor(Number(item.servedPersons)) : null;
  const breakfasts = item.breakfastPersons != null ? Number(item.breakfastPersons) || 0 : null;
  const open = typeof onItemClick === 'function' ? () => onItemClick(item.reservationId, item) : undefined;
  const detailItems = [
    [OPTION_COPY.drinks, amounts(item, [['coffee', 'Café'], ['tea', 'Thé'], ['chocolate', 'Chocolat'], ['milk', 'Lait']])],
    [OPTION_COPY.food, amounts(item, [['pastries', 'Viennoiseries'], ['cereals', 'Céréales'], ['bread', 'Pain']])],
    [OPTION_COPY.note, item.note],
  ];
  const hasDetail = detailItems.some(([, value]) => value);
  const meta = [item.propertyName, item.clientName, breakfasts != null ? `${breakfasts} ${plural(breakfasts, 'petit déjeuner', 'petits déjeuners')}` : partyLabel(item)].filter(Boolean).join(' · ');
  const tickLabel = done ? OPTION_COPY.prepared : OPTION_COPY.markPrepared;
  return (
    <PlanningLine
      data-kind={breakfast ? 'breakfast' : 'option'}
      time={item.time}
      icon={<theme.Icon />}
      tone={theme.tone}
      title={item.title}
      meta={meta}
      done={done}
      badges={served != null ? [{ label: `${served} ${plural(served, 'couvert', 'couverts')}`, status: 'info' }] : []}
      onClick={hasDetail ? undefined : open}
      ticks={typeof onToggleDone === 'function' ? [{ label: `${tickLabel} : ${item.title}`, checked: done, onChange: () => onToggleDone(item, !done), tooltip: tickLabel }] : []}
      defaultOpen={breakfast}
      detail={hasDetail ? (
        <>
          <LineDetails items={detailItems} />
          {open && (
            <Box sx={{ mt: 0.5 }}>
              <Button size="small" variant="outlined" color="inherit" startIcon={<ArticleOutlinedIcon />} onClick={open}>{breakfast ? OPTION_COPY.openPreparation : OPTION_COPY.openFiche}</Button>
            </Box>
          )}
        </>
      ) : null}
    />
  );
}

export default function OptionDayCard({ data, onItemClick, onToggleDone, theme = 'option' }) {
  if (!data || !Array.isArray(data.items) || data.items.length === 0) return null;
  return (
    <>
      {data.items.map((item, idx) => (
        <OccurrenceLine
          // eslint-disable-next-line react/no-array-index-key
          key={`${item.reservationId}-${item.optionId}-${item.time || ''}-${idx}`}
          item={item}
          onItemClick={onItemClick}
          onToggleDone={onToggleDone}
          theme={THEMES[theme] || THEMES.option}
          breakfast={theme === 'breakfast'}
        />
      ))}
    </>
  );
}
