/**
 * LodgingSwitcher — the studio opens on the places that have an app, « Lieux » (rule 48, specs/guest-app/guest-app-studio-bath-as-lodging.md rules 1-2):
 * every non-archived GuestFlow property, its live GuestFlow name, in GuestFlow's order, then the bath spaces with the bath icon. A place left out of
 * the app stays listed, greyed « Hors application », so it can be switched on from its Infos screen.
 *
 * Props: `lodgings`, `baths` (`GET /studio/lodgings`), `currentId` (a property), `currentBathId` (a resource), `onSelect(propertyId)`, `onSelectBath(resourceId)`.
 */
import {
  List, ListItemButton, ListItemIcon, ListItemText, ListSubheader,
} from '@mui/material';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import HotTubOutlinedIcon from '@mui/icons-material/HotTubOutlined';

function Place({ name, stateLabel, enabled, selected, icon, onClick }) {
  return (
    <ListItemButton selected={selected} aria-current={selected ? 'page' : undefined} onClick={onClick} sx={{ borderRadius: 2, minHeight: 44, opacity: enabled ? 1 : 0.62 }}>
      <ListItemIcon sx={{ minWidth: 36 }}>{icon}</ListItemIcon>
      <ListItemText
        primary={name}
        secondary={stateLabel}
        slotProps={{ primary: { sx: { fontWeight: selected ? 600 : 500 } }, secondary: { sx: { fontSize: 12 } } }}
      />
    </ListItemButton>
  );
}

export default function LodgingSwitcher({
  lodgings, baths = [], currentId = null, currentBathId = null, onSelect, onSelectBath = () => {},
}) {
  return (
    <List dense aria-label="Lieux" subheader={<ListSubheader disableSticky sx={{ bgcolor: 'transparent', lineHeight: '32px' }}>Lieux</ListSubheader>}>
      {lodgings.map((l) => (
        <Place key={`l${l.propertyId}`} name={l.name} stateLabel={l.stateLabel} enabled={l.enabled} selected={l.propertyId === currentId} icon={<HomeOutlinedIcon fontSize="small" />} onClick={() => onSelect(l.propertyId)} />
      ))}
      {baths.map((b) => (
        <Place key={`b${b.resourceId}`} name={b.name} stateLabel={b.stateLabel} enabled={b.enabled} selected={b.resourceId === currentBathId} icon={<HotTubOutlinedIcon fontSize="small" />} onClick={() => onSelectBath(b.resourceId)} />
      ))}
    </List>
  );
}
