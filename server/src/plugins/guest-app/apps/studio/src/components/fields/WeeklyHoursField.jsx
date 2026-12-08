/**
 * `weeklyHours` (rule 7): the week's service ranges, Monday first, up to `props.maxRanges` a day (`RangesEditor`), under a scope select — « Tous les logements » or one
 * lodging — that reads another scope's hours through the operation `read`. A lodging that follows the shared hours shows them `inert` until « Définir ses propres
 * horaires » (`ownField` of the draft); « Revenir aux horaires communs » (operation `backToShared`) gives them back. Every word is `props.texts`; the scope choices are
 * the options of the screen's `scopeField`. It draws its own card (title, scope select in the header) and, on its own, the `dateExceptions` of the screen read the same
 * scope (`ctx.shared.followsShared`).
 */
import { useEffect } from 'react';
import {
  Alert, Box, Button, MenuItem, TextField, Typography,
} from '@mui/material';
import Section from '../Section';
import RangesEditor from '../RangesEditor';

const SHARED = 'shared';
const fill = (text, name) => String(text || '').replace('{name}', name || '');

/** Moves the screen to another scope's hours: both sides, so the move itself is not a change to save. */
async function readScope(ctx, field, scope) {
  const result = await ctx.op(field.key, 'read', { scope });
  ctx.rebase({
    [field.props.scopeField]: scope, [field.props.ownField]: false, weekly: result.weekly, exceptions: result.exceptions,
  });
  ctx.setShared({ followsShared: result.followsShared });
  return result;
}

export const restoreAfterSave = async (field, ctx, previous) => {
  const scope = previous[field.props.scopeField];
  if (scope && scope !== SHARED) await readScope(ctx, field, scope);
};

export default function WeeklyHoursField({
  field, value, onChange, ctx, section,
}) {
  const { props } = field;
  const scope = ctx.draft[props.scopeField] || SHARED;
  const own = Boolean(ctx.draft[props.ownField]);
  const scopeField = ctx.getField(props.scopeField);
  const scopeName = ((scopeField && scopeField.options) || []).find((o) => o.value === scope);
  const name = scopeName ? scopeName.label : '';
  const followsShared = scope !== SHARED && Boolean(ctx.shared.followsShared);
  const editable = scope === SHARED || !followsShared || own;
  const weekly = value || {};

  useEffect(() => { if (ctx.shared.followsShared === undefined) ctx.setShared({ followsShared: props.followsShared }); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const changeScope = async (next) => {
    try {
      await readScope(ctx, field, next);
    } catch (err) {
      ctx.fail(err.message);
    }
  };
  const backToShared = async () => {
    ctx.setBusy(true);
    try {
      const result = await ctx.op(field.key, 'backToShared', { scope });
      ctx.rebase({ weekly: result.weekly, exceptions: result.exceptions, [props.ownField]: false });
      ctx.setShared({ followsShared: result.followsShared });
      ctx.notify(result.message || props.texts.backToSharedDone);
    } catch (err) {
      ctx.fail(err.message);
    } finally {
      ctx.setBusy(false);
    }
  };

  const scopeSelect = scopeField ? (
    <TextField select size="small" label={scopeField.label} value={scope} disabled={ctx.dirty} onChange={(e) => changeScope(e.target.value)} sx={{ minWidth: 220 }}>
      {(scopeField.options || []).map((o) => <MenuItem key={o.value} value={o.value}>{o.label}</MenuItem>)}
    </TextField>
  ) : null;

  const body = (
    <>
      {followsShared && !own ? (
        <Alert severity="info" action={<Button color="inherit" onClick={() => ctx.set(props.ownField, true)} sx={{ minHeight: 44 }}>{props.texts.defineOwn}</Button>}>
          {fill(props.texts.followsShared, name)}
        </Alert>
      ) : null}
      {scope !== SHARED && !followsShared ? (
        <Alert severity="info" action={<Button color="inherit" disabled={ctx.busy || ctx.dirty} onClick={backToShared} sx={{ minHeight: 44 }}>{props.texts.backToShared}</Button>}>
          {fill(props.texts.hasOwn, name)}
        </Alert>
      ) : null}
      <Box sx={{ display: 'grid', opacity: editable ? 1 : 0.6 }} inert={!editable}>
        {props.days.map((d) => (
          <Box key={d.key} role="group" aria-label={d.label} sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '120px 1fr' }, gap: 1, py: 1.5, borderBottom: 1, borderColor: 'divider', alignItems: 'start' }}>
            <Typography sx={{ fontWeight: 600, pt: { sm: 1.25 } }}>{d.label}</Typography>
            <Box>
              <RangesEditor ranges={weekly[d.key] || []} label={d.label} max={props.maxRanges} onChange={(ranges) => onChange({ ...weekly, [d.key]: ranges })} />
              {!(weekly[d.key] || []).length ? <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.5 }}>{props.closedLabel}</Typography> : null}
            </Box>
          </Box>
        ))}
      </Box>
    </>
  );
  if (!section) return body;
  return <Section id={section.key} title={section.title} description={section.description} action={scopeSelect}>{body}</Section>;
}
