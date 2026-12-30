/**
 * StudioIcon — the Studio's glyphs by the name GuestFlow sends (specs/guest-app/guest-app-studio-subject-interface.md rule 14: a
 * closed set shared with the guest app's `Icon` names, plus `modules`, `photos`, `application`, `service`). A subject names an icon,
 * never ships one; a name this build does not know draws the neutral « info » glyph.
 *
 * Props: `name`, `fontSize` (MUI size, `small` by default).
 */
import FenceIcon from '@mui/icons-material/Fence';
import WifiIcon from '@mui/icons-material/Wifi';
import ShoppingBagOutlinedIcon from '@mui/icons-material/ShoppingBagOutlined';
import HotTubOutlinedIcon from '@mui/icons-material/HotTubOutlined';
import PlaceOutlinedIcon from '@mui/icons-material/PlaceOutlined';
import MenuBookOutlinedIcon from '@mui/icons-material/MenuBookOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import StorefrontOutlinedIcon from '@mui/icons-material/StorefrontOutlined';
import DirectionsOutlinedIcon from '@mui/icons-material/DirectionsOutlined';
import PhoneOutlinedIcon from '@mui/icons-material/PhoneOutlined';
import ThermostatOutlinedIcon from '@mui/icons-material/ThermostatOutlined';
import ScheduleIcon from '@mui/icons-material/Schedule';
import TuneIcon from '@mui/icons-material/Tune';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import HomeWorkOutlinedIcon from '@mui/icons-material/HomeWorkOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import SettingsOutlinedIcon from '@mui/icons-material/SettingsOutlined';
import EvStationOutlinedIcon from '@mui/icons-material/EvStationOutlined';
import PhotoLibraryOutlinedIcon from '@mui/icons-material/PhotoLibraryOutlined';
import PublicIcon from '@mui/icons-material/Public';
import SyncIcon from '@mui/icons-material/Sync';
import BedOutlinedIcon from '@mui/icons-material/BedOutlined';
import MapOutlinedIcon from '@mui/icons-material/MapOutlined';

const GLYPHS = {
  gate: FenceIcon,
  wifi: WifiIcon,
  shop: ShoppingBagOutlinedIcon,
  bath: HotTubOutlinedIcon,
  soliomap: PlaceOutlinedIcon,
  places: StorefrontOutlinedIcon,
  booklet: MenuBookOutlinedIcon,
  orders: ReceiptLongOutlinedIcon,
  contacts: PhoneOutlinedIcon,
  directions: DirectionsOutlinedIcon,
  smartHome: ThermostatOutlinedIcon,
  evCharging: EvStationOutlinedIcon,
  clock: ScheduleIcon,
  service: ScheduleIcon,
  modules: TuneIcon,
  home: HomeOutlinedIcon,
  info: InfoOutlinedIcon,
  application: SettingsOutlinedIcon,
  photos: PhotoLibraryOutlinedIcon,
  bed: BedOutlinedIcon,
  estate: MapOutlinedIcon,
};

/** A page's action buttons draw the verbs the guest app's names stand for: `check` publishes, `ext` synchronises. */
const ACTION_GLYPHS = { check: PublicIcon, ext: SyncIcon };

/** A place's Infos screen draws the place's own glyph in the navigation (the home, the bath), as the former screens did. */
const PLACE_INFO_GLYPHS = { home: HomeWorkOutlinedIcon, bath: HotTubOutlinedIcon };

export function StudioIcon({ name, fontSize = 'small' }) {
  const Glyph = GLYPHS[name] || InfoOutlinedIcon;
  return <Glyph fontSize={fontSize} />;
}

/** The icon of a page-bar action or an action button. */
export function ActionIcon({ name, fontSize }) {
  const Glyph = ACTION_GLYPHS[name] || GLYPHS[name] || InfoOutlinedIcon;
  return <Glyph fontSize={fontSize} />;
}

/** The icon of a screen in the navigation: `info` takes the subject's own glyph. */
export function ScreenIcon({ screen, subject }) {
  if (screen.icon === 'info' && !subject.singleton && PLACE_INFO_GLYPHS[subject.icon]) {
    const Glyph = PLACE_INFO_GLYPHS[subject.icon];
    return <Glyph fontSize="small" />;
  }
  return <StudioIcon name={screen.icon} />;
}

export default StudioIcon;
