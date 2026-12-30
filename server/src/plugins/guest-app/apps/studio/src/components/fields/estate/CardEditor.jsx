/**
 * The open card (specs/guest-app/guest-app-estate-map.md rules 13-17, 20, 24): its words, cover, visibility, online switch, view and blocks. The page bar saves it.
 *
 * Props: `form`, `stored` (the card as saved, or null), `errors` (`{ fields, blocks }`), `onChange(patch)`, `onPublish(published)`,
 * `offlineReason` (why it cannot go online), `onFrame()`, `onResetView()`, `onRemove()`, `props` (the field's), `busy`.
 */
import {
  Box, Button, Chip, FormControlLabel, IconButton, Paper, Switch, ToggleButton, ToggleButtonGroup, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import DownloadIcon from '@mui/icons-material/Download';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import BilingualField from '../../BilingualField';
import MediaPicker from '../../MediaPicker';
import SortableList, { moveItem } from '../../SortableList';
import BlockEditor, { emptyData } from '../../BlockEditor';
import { newBlock } from '../../../utils/pageDraft';
import { isPlaced } from '../../../utils/estateCard';
import { api } from '../../../services/api';

const ELSEWHERE = ['card', 'position', 'view', 'blocks', 'fromArrival', 'published'];

export default function CardEditor({
  form, stored, errors, onChange, onPublish, offlineReason, onFrame, onResetView, onRemove, props, busy,
}) {
  const { texts, limits } = props;
  const labelOf = (type) => (props.blockTypes.find((b) => b.type === type) || { label: type }).label;
  const published = Boolean(stored && stored.published);
  const setBlocks = (blocks) => onChange({ blocks });
  return (
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: 'minmax(0,1fr)', minWidth: 0 }}>
      {ELSEWHERE.map((key) => (errors.fields[key] ? <ErrorAlert key={key} message={errors.fields[key]} /> : null))}
      <BilingualField label={texts.title} value={form.title} required maxLength={limits.title} error={errors.fields.title} onChange={(title) => onChange({ title })} />
      <BilingualField label={texts.teaser} value={form.teaser} maxLength={limits.teaser} error={errors.fields.teaser} onChange={(teaser) => onChange({ teaser })} />
      <Box>
        <MediaPicker label={texts.cover} mediaId={form.coverMediaId} onChange={(coverMediaId) => onChange({ coverMediaId })} />
        {errors.fields.coverMediaId ? <Typography variant="caption" color="error">{errors.fields.coverMediaId}</Typography> : null}
      </Box>
      <Box>
        <Typography variant="body2" sx={{ fontWeight: 600, mb: 1 }}>{texts.visibility}</Typography>
        <ToggleButtonGroup exclusive size="small" aria-label={texts.visibility} value={form.fromArrival} onChange={(e, value) => value !== null && onChange({ fromArrival: value })} sx={{ flexWrap: 'wrap' }}>
          <ToggleButton value={false} sx={{ minHeight: 44 }}>{texts.visibleNow}</ToggleButton>
          <ToggleButton value sx={{ minHeight: 44 }}>{texts.visibleFromArrival}</ToggleButton>
        </ToggleButtonGroup>
      </Box>
      <Box>
        <FormControlLabel
          control={<Switch checked={published} disabled={busy || (!published && Boolean(offlineReason))} onChange={(e) => onPublish(e.target.checked)} />}
          label={texts.online}
          sx={{ minHeight: 44 }}
        />
        {!published && offlineReason ? <Typography variant="caption" sx={{ display: 'block', color: 'text.secondary' }}>{offlineReason}</Typography> : null}
      </Box>
      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
        <Typography variant="body2" sx={{ fontWeight: 600 }}>{texts.viewTitle}</Typography>
        <Button variant="outlined" disabled={!isPlaced(form)} onClick={onFrame} sx={{ minHeight: 44 }}>{texts.setView}</Button>
        <Button color="inherit" onClick={onResetView} sx={{ minHeight: 44 }}>{texts.resetView}</Button>
      </Box>

      <Typography component="h3" variant="subsectionHeader">{texts.blocks}</Typography>
      {form.blocks.length ? (
        <SortableList
          items={form.blocks}
          getKey={(b) => b.key}
          label={(b) => labelOf(b.type)}
          onMove={(from, to) => setBlocks(moveItem(form.blocks, from, to))}
          renderItem={(block, { handle, up, down }) => (
            <Paper variant="outlined" component="section" aria-label={labelOf(block.type)} sx={{ p: 1.5, display: 'grid', gridTemplateColumns: 'minmax(0,1fr)', gap: 1.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
                {handle}
                <Typography variant="body2" sx={{ fontWeight: 600, flex: 1 }}>{labelOf(block.type)}</Typography>
                {up}
                {down}
                <Tooltip title={texts.removeBlock}>
                  <IconButton aria-label={`${texts.removeBlock} (${labelOf(block.type)})`} color="error" onClick={() => setBlocks(form.blocks.filter((b) => b.key !== block.key))} sx={{ width: 44, height: 44 }}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              </Box>
              {errors.blocks[block.key] ? <ErrorAlert message={errors.blocks[block.key]} /> : null}
              <BlockEditor
                type={block.type}
                data={block.data}
                onChange={(data) => onChange((current) => ({ blocks: current.blocks.map((b) => (b.key === block.key ? { ...b, data } : b)) }))}
                pages={props.pages}
                items={props.soldItems}
                placeCategories={props.placeCategories}
              />
            </Paper>
          )}
        />
      ) : null}
      <Box role="group" aria-label={texts.addBlock} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {props.blockTypes.map((b) => (
          <Chip key={b.type} icon={<AddIcon />} label={b.label} variant="outlined" clickable disabled={form.blocks.length >= limits.blocks} onClick={() => setBlocks([...form.blocks, newBlock(b.type, emptyData(b.type))])} sx={{ minHeight: 44, borderRadius: 999 }} />
        ))}
      </Box>

      {stored ? (
        <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          <Button component="a" href={api.estateRecipeUrl(stored.id)} download color="inherit" startIcon={<DownloadIcon />} sx={{ minHeight: 44 }}>{texts.exportLabel}</Button>
          <Button color="error" startIcon={<DeleteIcon />} disabled={busy} onClick={onRemove} sx={{ minHeight: 44 }}>{texts.removeLabel}</Button>
        </Box>
      ) : null}
    </Box>
  );
}
