/**
 * `homeBlocks` (rule 7): what a lodging's « Domotique » page shows — six blocks, each on or off, in order, each fed by an equipment Sowel described (guest-app
 * home-automation rules 12-16). The channel's state, the pickers and every word are `field.props`; a refusal is the server's, at `blocks.<n>.…`, drawn under the field it
 * names. It draws the channel row and its own card (title, description from the section).
 */
import { Fragment } from 'react';
import {
  Box, Button, Checkbox, FormControlLabel, IconButton, MenuItem, Switch, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import StatusBadge from '@guestflow/components/StatusBadge';
import Section from '../Section';
import SortableList, { moveItem } from '../SortableList';

/** The equipment picker of a block or an item: the server's choices, a gone equipment flagged. */
function EquipmentPicker({
  label, value, choices, error, onChange, id, emptyLabel,
}) {
  const current = choices.find((c) => c.id === value);
  return (
    <TextField
      id={id}
      select
      fullWidth
      size="small"
      label={label}
      value={value || ''}
      onChange={(e) => onChange(e.target.value || null)}
      error={Boolean(error || (current && (current.gone || current.disabled)))}
      helperText={error || (current && (current.gone || current.disabled)) || ' '}
    >
      <MenuItem value=""><em>{emptyLabel}</em></MenuItem>
      {choices.map((c) => <MenuItem key={c.id} value={c.id} disabled={Boolean(c.disabled) && c.id !== value}>{c.label}</MenuItem>)}
    </TextField>
  );
}

function ListItems({
  kind, bi, block, choices, heatings, props, errors, errorKey, onChange,
}) {
  const meta = props.texts[kind];
  const err = (ii, f) => errors[`${errorKey}.${bi}.items.${ii}.${f}`];
  const setItem = (ii, patch) => onChange({ ...block, items: block.items.map((it, j) => (j === ii ? { ...it, ...patch } : it)) });
  const full = block.items.length >= meta.max;
  return (
    <Box sx={{ display: 'grid', gap: 1.5 }}>
      {block.items.map((item, ii) => {
        const choice = choices.find((c) => c.id === item.equipmentId);
        const entrusted = Boolean(choice && choice.guestSwitchable);
        return (
          // eslint-disable-next-line react/no-array-index-key
          <Box key={item.id || `new-${ii}`} sx={{ p: 1.5, borderRadius: 2, bgcolor: 'background.default', display: 'grid', gap: 1 }}>
            <Box sx={{ display: 'grid', gap: 1, gridTemplateColumns: { xs: 'minmax(0,1fr) 44px', sm: 'minmax(0,1fr) minmax(0,1.2fr) 44px' }, alignItems: 'start' }}>
              <TextField
                size="small"
                label={props.itemLabel}
                value={item.label}
                onChange={(e) => setItem(ii, { label: e.target.value })}
                error={Boolean(err(ii, 'label'))}
                helperText={err(ii, 'label') || ' '}
                slotProps={{ htmlInput: { maxLength: 60 } }}
              />
              <Box sx={{ gridColumn: { xs: '1 / 2', sm: 'auto' }, gridRow: { xs: 2, sm: 'auto' } }}>
                <EquipmentPicker
                  id={`home-${kind}-${ii}-equipment`}
                  label={meta.picker}
                  value={item.equipmentId}
                  choices={choices}
                  error={err(ii, 'equipmentId')}
                  emptyLabel={props.pickLabel}
                  onChange={(equipmentId) => {
                    const next = choices.find((c) => c.id === equipmentId);
                    setItem(ii, { equipmentId, ...(kind === 'lights' && !(next && next.guestSwitchable) ? { pilotable: false } : {}) });
                  }}
                />
              </Box>
              <Tooltip title={props.removeLabel}>
                <IconButton aria-label={`${props.removeLabel} ${item.label || 'cet élément'}`} onClick={() => onChange({ ...block, items: block.items.filter((_, j) => j !== ii) })} sx={{ width: 44, height: 44, gridRow: { xs: '1 / 3', sm: 'auto' } }}>
                  <DeleteOutlineIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
            {kind === 'rooms' && heatings.length ? (
              <EquipmentPicker
                id={`home-rooms-${ii}-heating`}
                label={props.heatingLabel}
                emptyLabel={props.noHeatingLabel}
                value={item.heatingId}
                choices={heatings}
                error={err(ii, 'heatingId')}
                onChange={(heatingId) => setItem(ii, { heatingId })}
              />
            ) : null}
            {kind === 'lights' ? (
              <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 1.5 }}>
                <FormControlLabel
                  control={<Checkbox checked={Boolean(item.pilotable)} disabled={!entrusted && !item.pilotable} onChange={(e) => setItem(ii, { pilotable: e.target.checked })} />}
                  label={props.pilotableLabel}
                  sx={{ minHeight: 44, mr: 0 }}
                />
                <Typography variant="body2" sx={{ color: err(ii, 'pilotable') ? 'error.main' : 'text.secondary' }}>
                  {err(ii, 'pilotable') || (!item.equipmentId ? '' : (!entrusted ? props.pilotableHints.notEntrusted : (item.pilotable ? props.pilotableHints.pilotable : props.pilotableHints.readOnly)))}
                </Typography>
              </Box>
            ) : null}
          </Box>
        );
      })}
      {errors[`${errorKey}.${bi}.items`] ? <Typography variant="body2" color="error">{errors[`${errorKey}.${bi}.items`]}</Typography> : null}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
        <Button
          variant="outlined"
          startIcon={<AddIcon />}
          disabled={full}
          onClick={() => onChange({ ...block, items: [...block.items, kind === 'rooms' ? { label: '', equipmentId: null } : { label: '', equipmentId: null, pilotable: false }] })}
        >
          {meta.add}
        </Button>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>{props.itemsCount.replace('{n}', block.items.length).replace('{max}', meta.max)}</Typography>
      </Box>
    </Box>
  );
}

export default function HomeBlocksField({
  field, value, onChange, errors = {}, ctx, section,
}) {
  const { props } = field;
  const blocks = value || [];
  const { channel, pickers } = props;
  const setBlock = (bi, block) => onChange(blocks.map((b, j) => (j === bi ? block : b)));
  const body = (
    <SortableList
      items={blocks}
      getKey={(b) => b.kind}
      label={(b) => props.texts[b.kind].title}
      onMove={(from, to) => onChange(moveItem(blocks, from, to))}
      renderItem={(block, { index: bi, handle, up, down }) => {
        const meta = props.texts[block.kind];
        return (
          <Box sx={{ py: 1, borderBottom: 1, borderColor: 'divider', display: 'grid', gap: 1.5 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: { xs: 1, sm: 1.5 } }}>
              {handle}
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 600 }}>{meta.title}</Typography>
                <Typography variant="body2" sx={{ color: 'text.secondary' }}>{block.on ? meta.description : props.offHint}</Typography>
              </Box>
              <Box sx={{ display: 'flex', gap: { xs: 0.5, sm: 1 } }}>{up}{down}</Box>
              <Switch checked={block.on} onChange={(e) => setBlock(bi, { ...block, on: e.target.checked })} slotProps={{ input: { 'aria-label': `${meta.title} pour ${ctx.name}` } }} />
            </Box>
            {block.on ? (
              <Box sx={{ pl: { xs: 0, sm: 6 } }}>
                {props.listKinds.includes(block.kind) ? (
                  <ListItems kind={block.kind} bi={bi} block={block} choices={pickers[block.kind] || []} heatings={pickers.heating || []} props={props} errors={errors} errorKey={field.key} onChange={(next) => setBlock(bi, next)} />
                ) : (
                  <EquipmentPicker
                    id={`home-${block.kind}-equipment`}
                    label={meta.picker}
                    value={block.equipmentId}
                    choices={pickers[block.kind] || []}
                    error={errors[`${field.key}.${bi}.equipmentId`]}
                    emptyLabel={props.pickLabel}
                    onChange={(equipmentId) => setBlock(bi, { ...block, equipmentId })}
                  />
                )}
              </Box>
            ) : null}
          </Box>
        );
      }}
    />
  );
  return (
    <Fragment>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
        <StatusBadge status={props.channelBadges[channel.state] || 'neutral'} label={channel.message} wrap />
        {channel.state === 'off' || channel.state === 'never' ? (
          <Button href={props.integrationsLink.to} variant="text" size="small">{props.integrationsLink.label}</Button>
        ) : null}
      </Box>
      {section ? <Section id={section.key} title={section.title} description={section.description}>{body}</Section> : body}
    </Fragment>
  );
}
