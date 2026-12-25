/**
 * `shopItems` (rule 7): the articles GuestFlow links to the place and how the app presents those it sells (guest-app rules 22-24, 37bis, 39, 48, 50). The price, the
 * title, the category and the stock are GuestFlow's — shown here, changed there (`item.link`, `props.linkLabel`); the sell switch and the presentation are the draft's.
 * Every word is `field.props.labels`; the limits are `field.props.constraints`. The value is the list of articles, each carrying its presentation fields.
 */
import { useState } from 'react';
import {
  Box, ButtonBase, Collapse, FormControlLabel, Link, Paper, Switch, TextField, Typography,
} from '@mui/material';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import EmptyState from '@guestflow/components/EmptyState';
import StatusBadge from '@guestflow/components/StatusBadge';
import MediaPicker from '../MediaPicker';
import { thumbOf } from '../MediaDialog';

const keyOf = (item) => `${item.kind}:${item.id}`;

function ItemRow({
  item, props, media, open, onToggle, onChange, error,
}) {
  const { labels, constraints } = props;
  const photo = media.find((m) => m.id === item.mediaId);
  const link = props.links[item.kind];
  const panelId = `item-${item.kind}-${item.id}`;
  const sellable = item.sellable.ok;
  const state = !sellable
    ? <StatusBadge status="neutral" label={labels.notSellable} />
    : (item.sold ? <StatusBadge status="success" label={labels.isSold} /> : <StatusBadge status="neutral" label={labels.notSold} />);
  return (
    <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: { xs: 'wrap', sm: 'nowrap' }, gap: 1.5, p: { xs: 1.5, sm: 2 } }}>
        <Box sx={{ width: 48, height: 48, borderRadius: 2, overflow: 'hidden', bgcolor: 'action.hover', flexShrink: 0 }}>
          {photo ? <Box component="img" src={thumbOf(photo)} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : null}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <ButtonBase onClick={onToggle} aria-expanded={open} aria-controls={panelId} sx={{ display: 'flex', gap: 0.5, alignItems: 'center', textAlign: 'left', borderRadius: 1, minHeight: 44 }}>
            <Typography sx={{ fontWeight: 600 }}>{item.title}</Typography>
            <ExpandMoreIcon fontSize="small" sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 160ms', color: 'text.secondary' }} />
          </ButtonBase>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {item.subtitle}
            {item.subtitle ? ' · ' : ''}
            <Link href={link} target="_blank" rel="noopener">{props.linkLabel}</Link>
          </Typography>
          {!sellable && item.sellable.reason ? <Typography variant="body2" sx={{ color: 'text.secondary', mt: 0.5 }}>{item.sellable.reason}</Typography> : null}
          {error ? <Typography variant="body2" color="error">{error}</Typography> : null}
        </Box>
        <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap', justifyContent: { xs: 'flex-start', sm: 'flex-end' }, flexBasis: { xs: '100%', sm: 'auto' } }}>
          {item.stockBadge ? <StatusBadge status={item.stockBadge.status} label={item.stockBadge.label} /> : null}
          {state}
        </Box>
      </Box>
      <Collapse in={open} unmountOnExit>
        <Box id={panelId} sx={{ display: 'grid', gap: 2, p: { xs: 1.5, sm: 2 }, pt: 0, borderTop: 1, borderColor: 'divider' }}>
          <FormControlLabel
            sx={{ mt: 1.5 }}
            control={<Switch checked={Boolean(item.sold)} disabled={!sellable} onChange={(e) => onChange({ sold: e.target.checked })} />}
            label={labels.sold}
          />
          <MediaPicker label={labels.photo} ratio={constraints.photoRatio} mediaId={item.mediaId} media={media} onChange={(mediaId) => onChange({ mediaId })} />
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
            <TextField label={labels.shortDescriptionFr} value={item.shortDescriptionFr || ''} onChange={(e) => onChange({ shortDescriptionFr: e.target.value })} helperText={`${(item.shortDescriptionFr || '').length}/${constraints.shortDescription.maxLength}`} multiline minRows={2} slotProps={{ htmlInput: { maxLength: constraints.shortDescription.maxLength } }} />
            <TextField label={labels.shortDescriptionEn} value={item.shortDescriptionEn || ''} onChange={(e) => onChange({ shortDescriptionEn: e.target.value })} helperText={`${(item.shortDescriptionEn || '').length}/${constraints.shortDescription.maxLength}`} multiline minRows={2} slotProps={{ htmlInput: { maxLength: constraints.shortDescription.maxLength, lang: 'en' } }} />
            <TextField label={labels.maxQuantity} type="number" value={item.maxQuantity ?? ''} onChange={(e) => onChange({ maxQuantity: e.target.value === '' ? null : Number(e.target.value) })} slotProps={{ htmlInput: { min: constraints.maxQuantity.min, max: constraints.maxQuantity.max, inputMode: 'numeric' } }} />
            {item.kind === 'option' ? (
              <Box sx={{ display: 'grid', gap: 1 }}>
                <FormControlLabel control={<Switch checked={Boolean(item.needsStaff)} onChange={(e) => onChange({ needsStaff: e.target.checked })} />} label={labels.needsStaff} />
                {item.needsStaff ? (
                  <TextField label={labels.leadMinutes} type="number" value={item.leadMinutes ?? ''} onChange={(e) => onChange({ leadMinutes: e.target.value === '' ? null : Number(e.target.value) })} slotProps={{ htmlInput: { min: constraints.leadMinutes.min, max: constraints.leadMinutes.max, inputMode: 'numeric' } }} />
                ) : null}
              </Box>
            ) : (
              <Typography variant="body2" sx={{ color: 'text.secondary', alignSelf: 'center' }}>{labels.noLead}</Typography>
            )}
          </Box>
          {item.stockable ? (
            <Box sx={{ display: 'grid', gap: 0.5 }}>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{labels.stock}</Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>{item.stockLine}</Typography>
              <Typography variant="body2">{labels.stockHelp} <Link href={link} target="_blank" rel="noopener">{props.linkLabel}</Link></Typography>
            </Box>
          ) : null}
        </Box>
      </Collapse>
    </Paper>
  );
}

export default function ShopItemsField({
  field, value, onChange, errors = {}, ctx, section,
}) {
  const [open, setOpen] = useState(null);
  const items = value || [];
  const change = (item, patch) => onChange(items.map((i) => (keyOf(i) === keyOf(item) ? { ...i, ...patch } : i)));
  return (
    <>
      {section && section.description ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>{section.description}</Typography> : null}
      {!items.length ? <EmptyState message={field.props.emptyMessage} /> : null}
      {items.map((item, index) => (
        <ItemRow
          key={keyOf(item)}
          item={item}
          props={field.props}
          media={ctx.media}
          open={open === keyOf(item)}
          error={errors[`${field.key}.${index}`]}
          onToggle={() => setOpen((o) => (o === keyOf(item) ? null : keyOf(item)))}
          onChange={(patch) => change(item, patch)}
        />
      ))}
    </>
  );
}
