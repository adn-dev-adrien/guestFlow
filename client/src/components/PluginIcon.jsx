/**
 * PluginIcon — the icon a plugin's manifest names (`icon`), as the Plugins pages draw it
 * (specs/plugins/plugins-list-detail.md rules 4, 6); an unknown name falls back to the extension icon.
 *
 * Props:
 *   name        string   the manifest's `icon`
 *   ...props             passed to the MUI icon (fontSize, sx…)
 */
import React from 'react';
import HotTubIcon from '@mui/icons-material/HotTub';
import LocalLaundryServiceIcon from '@mui/icons-material/LocalLaundryService';
import LanguageIcon from '@mui/icons-material/Language';
import KeyIcon from '@mui/icons-material/Key';
import UmbrellaIcon from '@mui/icons-material/Umbrella';
import PaymentsIcon from '@mui/icons-material/Payments';
import EventIcon from '@mui/icons-material/Event';
import MenuBookIcon from '@mui/icons-material/MenuBook';
import MeetingRoomIcon from '@mui/icons-material/MeetingRoom';
import TrendingUpIcon from '@mui/icons-material/TrendingUp';
import SchoolIcon from '@mui/icons-material/School';
import ThunderstormIcon from '@mui/icons-material/Thunderstorm';
import MarkEmailReadIcon from '@mui/icons-material/MarkEmailRead';
import BookmarkIcon from '@mui/icons-material/Bookmark';
import TravelExploreIcon from '@mui/icons-material/TravelExplore';
import ExtensionIcon from '@mui/icons-material/Extension';

const ICONS = {
  'hot-tub': HotTubIcon,
  laundry: LocalLaundryServiceIcon,
  language: LanguageIcon,
  key: KeyIcon,
  umbrella: UmbrellaIcon,
  payments: PaymentsIcon,
  event: EventIcon,
  book: MenuBookIcon,
  door: MeetingRoomIcon,
  'trending-up': TrendingUpIcon,
  school: SchoolIcon,
  thunderstorm: ThunderstormIcon,
  mail: MarkEmailReadIcon,
  bookmark: BookmarkIcon,
  'travel-explore': TravelExploreIcon,
};

export default function PluginIcon({ name, ...props }) {
  const Icon = ICONS[name] || ExtensionIcon;
  return <Icon {...props} />;
}
