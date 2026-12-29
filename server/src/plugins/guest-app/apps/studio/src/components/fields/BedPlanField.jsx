/**
 * `bedPlan` (specs/guest-app/guest-app-party-and-beds.md rules 11-12, studio-subject-interface rule 7): the bed plan of a lodging as floors → rooms → beds. Each room has its beds
 * (a type from the closed catalogue, flagged « d'appoint » or not), the cots it can take and an optional annotation (the room's, and each bed's, 120 characters); « Ajouter » up to the limits the server sends. The value is `{ floors }` or null once
 * emptied; an item carries the server-made `id` it was given (a new one has none: the server issues it at the save, so an assignment survives a rename). A refused sub-field is the
 * server's sentence at `<key>.floors.<i>.rooms.<j>.beds.<k>.type`. It draws its own card, « Ajouter un étage » in the header. On a phone the beds stack.
 * While there is a single floor it is not shown: the rooms alone, « Ajouter un étage » once one exists (rule 42).
 */
import {
  Box, Button, Checkbox, FormControlLabel, IconButton, MenuItem, TextField, Tooltip, Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutlined';
import Section from '../Section';

const blankRoom = () => ({ name: '', cots: 0, beds: [{ type: 'double', extra: false }] });

function Remove({ label, onClick }) {
  return (
    <Tooltip title={label}>
      <IconButton aria-label={label} color="error" onClick={onClick} sx={{ width: 44, height: 44, border: 1, borderColor: 'error.main' }}>
        <DeleteOutlineIcon fontSize="small" />
      </IconButton>
    </Tooltip>
  );
}

export default function BedPlanField({
  field, value, onChange, errors = {}, section,
}) {
  const { props } = field;
  const { labels, limits } = props;
  const floors = (value && value.floors) || [];
  // A single floor left without a room is no plan (rule 42).
  const emit = (next) => onChange(next.length > 1 || next[0]?.rooms.length ? { floors: next } : null);
  const setFloor = (fi, patch) => emit(floors.map((f, i) => (i === fi ? { ...f, ...patch } : f)));
  const setRoom = (fi, ri, patch) => setFloor(fi, { rooms: floors[fi].rooms.map((r, i) => (i === ri ? { ...r, ...patch } : r)) });
  const setBed = (fi, ri, bi, patch) => setRoom(fi, ri, { beds: floors[fi].rooms[ri].beds.map((b, i) => (i === bi ? { ...b, ...patch } : b)) });
  const err = (path) => errors[`${field.key}.${path}`];
  const single = floors.length === 1;
  const floorFrame = { border: 1, borderColor: 'divider', borderRadius: 2, p: { xs: 1.5, sm: 2 } };

  const body = (
    <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
      {!floors.length && props.emptyNote ? <Typography variant="body2" sx={{ color: 'text.secondary' }}>{props.emptyNote}</Typography> : null}
      {err('') || errors[field.key] ? <Typography variant="body2" color="error">{errors[field.key]}</Typography> : null}
      {!floors.length ? (
        <Button startIcon={<AddIcon />} variant="outlined" onClick={() => emit([{ name: '', rooms: [blankRoom()] }])} sx={{ minHeight: 44, justifySelf: 'start' }}>
          {labels.addRoom}
        </Button>
      ) : null}
      {floors.map((floor, fi) => (
        // eslint-disable-next-line react/no-array-index-key
        <Box key={fi} {...(single ? {} : { role: 'group', 'aria-label': floor.name || `${labels.floorName} ${fi + 1}` })} sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.5, ...(single ? {} : floorFrame) }}>
          {single ? null : (
            <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
              <TextField
                label={labels.floorName}
                value={floor.name || ''}
                onChange={(e) => setFloor(fi, { name: e.target.value })}
                error={Boolean(err(`floors.${fi}.name`))}
                helperText={err(`floors.${fi}.name`) || undefined}
                slotProps={{ htmlInput: { maxLength: limits.name } }}
                fullWidth
              />
              <Remove label={labels.removeFloor} onClick={() => emit(floors.filter((_, i) => i !== fi))} />
            </Box>
          )}
          {floor.rooms.map((room, ri) => (
            // eslint-disable-next-line react/no-array-index-key
            <Box key={ri} role="group" aria-label={room.name || `${labels.roomName} ${ri + 1}`} sx={{ bgcolor: 'background.default', borderRadius: 2, p: { xs: 1.5, sm: 2 }, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.5 }}>
              <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
                <TextField
                  label={labels.roomName}
                  value={room.name || ''}
                  onChange={(e) => setRoom(fi, ri, { name: e.target.value })}
                  error={Boolean(err(`floors.${fi}.rooms.${ri}.name`))}
                  helperText={err(`floors.${fi}.rooms.${ri}.name`) || undefined}
                  slotProps={{ htmlInput: { maxLength: limits.name } }}
                  fullWidth
                />
                <Remove label={labels.removeRoom} onClick={() => setFloor(fi, { rooms: floor.rooms.filter((_, i) => i !== ri) })} />
              </Box>
              <TextField
                label={labels.roomNote}
                value={room.note || ''}
                onChange={(e) => setRoom(fi, ri, { note: e.target.value })}
                error={Boolean(err(`floors.${fi}.rooms.${ri}.note`))}
                helperText={err(`floors.${fi}.rooms.${ri}.note`) || undefined}
                slotProps={{ htmlInput: { maxLength: limits.note } }}
                fullWidth
              />
              {room.beds.map((bed, bi) => (
                // eslint-disable-next-line react/no-array-index-key
                <Box key={bi} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
                  <TextField
                    select
                    label={labels.bedType}
                    value={bed.type}
                    onChange={(e) => setBed(fi, ri, bi, { type: e.target.value, extra: e.target.value === 'extra' ? true : bed.extra })}
                    error={Boolean(err(`floors.${fi}.rooms.${ri}.beds.${bi}.type`))}
                    helperText={err(`floors.${fi}.rooms.${ri}.beds.${bi}.type`) || undefined}
                    sx={{ flex: '1 1 200px' }}
                  >
                    {props.types.map((type) => <MenuItem key={type.value} value={type.value}>{`${type.label} · ${type.places} pl.`}</MenuItem>)}
                  </TextField>
                  <FormControlLabel
                    sx={{ minHeight: 44, m: 0 }}
                    control={<Checkbox checked={Boolean(bed.extra)} disabled={bed.type === 'extra'} onChange={(e) => setBed(fi, ri, bi, { extra: e.target.checked })} />}
                    label={labels.extra}
                  />
                  <Remove label={labels.removeBed} onClick={() => setRoom(fi, ri, { beds: room.beds.filter((_, i) => i !== bi) })} />
                  <TextField
                    label={labels.bedNote}
                    value={bed.note || ''}
                    onChange={(e) => setBed(fi, ri, bi, { note: e.target.value })}
                    error={Boolean(err(`floors.${fi}.rooms.${ri}.beds.${bi}.note`))}
                    helperText={err(`floors.${fi}.rooms.${ri}.beds.${bi}.note`) || undefined}
                    slotProps={{ htmlInput: { maxLength: limits.note } }}
                    sx={{ flex: '1 1 100%' }}
                  />
                </Box>
              ))}
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center', justifyContent: 'space-between' }}>
                <Button startIcon={<AddIcon />} disabled={room.beds.length >= limits.beds} onClick={() => setRoom(fi, ri, { beds: [...room.beds, { type: 'single', extra: false }] })} sx={{ minHeight: 44 }}>
                  {labels.addBed}
                </Button>
                <TextField
                  type="number"
                  label={labels.cots}
                  value={room.cots ?? 0}
                  onChange={(e) => setRoom(fi, ri, { cots: Math.max(0, Math.min(limits.cots, Number(e.target.value) || 0)) })}
                  error={Boolean(err(`floors.${fi}.rooms.${ri}.cots`))}
                  helperText={err(`floors.${fi}.rooms.${ri}.cots`) || undefined}
                  slotProps={{ htmlInput: { min: 0, max: limits.cots, inputMode: 'numeric' } }}
                  sx={{ width: 170 }}
                />
              </Box>
              {err(`floors.${fi}.rooms.${ri}`) ? <Typography variant="body2" color="error">{err(`floors.${fi}.rooms.${ri}`)}</Typography> : null}
            </Box>
          ))}
          <Button startIcon={<AddIcon />} variant="outlined" disabled={floor.rooms.length >= limits.rooms} onClick={() => setFloor(fi, { rooms: [...floor.rooms, blankRoom()] })} sx={{ minHeight: 44, justifySelf: 'start' }}>
            {labels.addRoom}
          </Button>
        </Box>
      ))}
      <Typography variant="caption" sx={{ color: 'text.secondary' }}>{`${labels.extraHelp} ${labels.noteHelp}`}</Typography>
    </Box>
  );
  if (!section) return body;
  return (
    <Section
      id={section.key}
      title={section.title}
      description={section.description}
      action={floors.some((f) => f.rooms.length) ? (
        <Button variant="outlined" startIcon={<AddIcon />} disabled={floors.length >= limits.floors} onClick={() => emit([...floors, { name: '', rooms: [blankRoom()] }])} sx={{ minHeight: 44 }}>
          {labels.addFloor}
        </Button>
      ) : null}
    >
      {body}
    </Section>
  );
}
