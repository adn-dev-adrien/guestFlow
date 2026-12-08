/**
 * `moduleList` (rule 7): the modules a place offers, each on or off, in order — drag, or « Monter » / « Descendre ». Every word is the server's: the label, the
 * hint, the sentence while the module is off (`props.offHint`), the warning when its prerequisite is missing (« Sans tuile tant que… », rule 20). A `locked` module is
 * always on. Props: the renderer contract of `FieldRenderer`; `ctx.name` names the place in the switches' labels.
 */
import { Box, Switch, Typography } from '@mui/material';
import SortableList, { moveItem } from '../SortableList';
import StudioIcon from '../StudioIcon';

export default function ModuleListField({ field, value, onChange, error, ctx }) {
  const modules = value || [];
  const setOn = (key, on) => onChange(modules.map((m) => (m.key === key ? { ...m, on } : m)));
  return (
    <>
      {error ? <Typography variant="body2" color="error">{error}</Typography> : null}
      <SortableList
        items={modules}
        getKey={(m) => m.key}
        label={(m) => m.label}
        onMove={(from, to) => onChange(moveItem(modules, from, to))}
        renderItem={(m, { handle, up, down }) => (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 1, sm: 1.5 }, py: 0.5, borderBottom: 1, borderColor: 'divider' }}>
            {handle}
            <Box sx={{ width: 40, height: 40, borderRadius: 2, bgcolor: 'action.hover', display: { xs: 'none', sm: 'grid' }, placeItems: 'center', flexShrink: 0, color: 'primary.main' }}>
              <StudioIcon name={m.icon} />
            </Box>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography sx={{ fontWeight: 600 }}>{m.label}</Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>{m.on ? m.hint : field.props.offHint}</Typography>
              {m.on && m.warning ? <Typography variant="body2" sx={{ color: 'warning.text' }}>{m.warning}</Typography> : null}
            </Box>
            <Box sx={{ display: 'flex', gap: { xs: 0.5, sm: 1 } }}>{up}{down}</Box>
            <Switch
              checked={m.on}
              disabled={m.locked}
              onChange={(e) => setOn(m.key, e.target.checked)}
              slotProps={{ input: { 'aria-label': m.locked ? `${m.label}, toujours affichée` : `${m.label} pour ${ctx.name}` } }}
            />
          </Box>
        )}
      />
    </>
  );
}
