/**
 * `places` (rule 7): the shops, services and waste points around the estate (guest-app local-amenities rules 14-16) — one list for every lodging, grouped by category with
 * its count, a publish switch per place, those not verified for 12 months flagged, and the add / edit dialog (`PlaceDialog`) whose refusals are the server's, field by field
 * (`places.<field>`). Every change is an operation (`create`, `update`, `publish`, `remove`) that answers the fresh list. It draws its own card (« Ajouter un lieu » in the header).
 * Words are `field.props`; the sets (categories, kinds, accepts, energies, communes) are the value's.
 */
import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Chip, IconButton, Switch, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import ErrorAlert from '@guestflow/components/ErrorAlert';
import ConfirmDialog from '@guestflow/components/ConfirmDialog';
import Section from '../Section';
import PlaceDialog from '../PlaceDialog';

function PlaceRow({ place, props, onEdit, onDelete, onPublish }) {
  return (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 1, alignItems: 'center', py: 1, borderBottom: 1, borderColor: 'divider' }}>
      <Box sx={{ minWidth: 0 }}>
        <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{place.nameFr}</Typography>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>{place.commune} · {place.driveLabel} · {place.verifiedLabel}</Typography>
        <Box sx={{ display: 'flex', gap: 0.5, mt: 0.5, flexWrap: 'wrap' }}>
          {place.needsReview ? <Chip size="small" color="warning" label={props.reviewChip} /> : null}
          {!place.published ? <Chip size="small" label={props.hiddenChip} /> : null}
        </Box>
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'center' }}>
        <Tooltip title={place.published ? props.publishedTooltip : props.hiddenTooltip}>
          <Switch checked={place.published} onChange={(e) => onPublish(place, e.target.checked)} slotProps={{ input: { 'aria-label': `Publier ${place.nameFr}` } }} />
        </Tooltip>
        <Tooltip title={props.editLabel}>
          <IconButton aria-label={`${props.editLabel} ${place.nameFr}`} onClick={() => onEdit(place)} sx={{ width: 44, height: 44 }}><EditOutlinedIcon fontSize="small" /></IconButton>
        </Tooltip>
        <Tooltip title={props.removeLabel}>
          <IconButton aria-label={`${props.removeLabel} ${place.nameFr}`} onClick={() => onDelete(place)} sx={{ width: 44, height: 44 }}><DeleteOutlineIcon fontSize="small" /></IconButton>
        </Tooltip>
      </Box>
    </Box>
  );
}

export default function PlacesField({ field, value, ctx, section }) {
  const { props } = field;
  const [list, setList] = useState(value);
  useEffect(() => { setList(value); }, [value]);
  const [editing, setEditing] = useState(undefined);
  const [removing, setRemoving] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);

  // A place deleted elsewhere: say so, and read the screen again so the row goes.
  const refused = async (e) => {
    setError(e.message);
    if (e.code === 'PLACE_NOT_FOUND') await ctx.refresh();
  };
  const run = async (op, body) => {
    const result = await ctx.op(field.key, op, body);
    setList(result.value);
    return result;
  };
  const save = async (place) => {
    try {
      await run(editing ? 'update' : 'create', editing ? { id: editing.id, place } : { place });
    } catch (e) {
      if (e.code === 'INVALID_PLACE') throw Object.assign(e, { fields: Object.fromEntries(Object.entries(e.errors || {}).map(([k, v]) => [k.replace(/^places\./, ''), v])) });
      if (e.code !== 'PLACE_NOT_FOUND') throw e;
      setEditing(undefined);
      await refused(e);
      return;
    }
    setEditing(undefined);
    setNotice(props.notices.saved);
  };
  const publish = async (place, published) => {
    setError(null);
    try { await run('publish', { id: place.id, published }); } catch (e) { await refused(e); }
  };
  const remove = async () => {
    const place = removing;
    setRemoving(null);
    setError(null);
    try {
      await run('remove', { id: place.id });
      setNotice(props.notices.removed);
    } catch (e) {
      await refused(e);
    }
  };

  const body = (
    <>
      {error ? <ErrorAlert message={error} /> : null}
      {notice ? <Alert severity="success" onClose={() => setNotice(null)}>{notice}</Alert> : null}
      {list.reviewMessage ? <Alert severity="warning">{list.reviewMessage}</Alert> : null}
      {list.groups.map((g) => (
        <Box key={g.key} role="group" aria-label={g.label}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', pt: 1 }}>
            <Typography component="h3" variant="subtitle1" sx={{ fontWeight: 700 }}>{g.label}</Typography>
            <Chip size="small" variant="outlined" label={g.count} aria-label={`${g.count} lieu${g.count > 1 ? 'x' : ''}`} />
            {g.hiddenFromGuests ? <Chip size="small" color="warning" variant="outlined" label={props.hiddenCategoryChip} /> : null}
          </Box>
          {g.places.map((p) => <PlaceRow key={p.id} place={p} props={props} onEdit={setEditing} onDelete={setRemoving} onPublish={publish} />)}
        </Box>
      ))}
      <PlaceDialog
        open={editing !== undefined}
        onClose={() => setEditing(undefined)}
        place={editing || null}
        texts={props.dialog}
        categories={list.categories}
        wasteKinds={list.wasteKinds}
        accepts={list.accepts}
        energies={list.energies}
        communes={list.estate.communes}
        onSave={save}
      />
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={remove}
        title={props.confirmRemove.title}
        message={removing ? props.confirmRemove.message.replace('{name}', removing.nameFr) : ''}
        confirmLabel={props.confirmRemove.confirmLabel}
      />
    </>
  );
  if (!section) return body;
  return (
    <Section
      id={section.key}
      title={section.title}
      description={section.description}
      action={<Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing(null)} sx={{ minHeight: 44 }}>{props.addLabel}</Button>}
    >
      {body}
    </Section>
  );
}
