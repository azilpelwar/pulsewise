import type { IconType } from 'react-icons';
import {
  LiaArrowLeftSolid,
  LiaBarsSolid,
  LiaCalendarSolid,
  LiaCheckSolid,
  LiaChevronDownSolid,
  LiaChevronLeftSolid,
  LiaChevronRightSolid,
  LiaChevronUpSolid,
  LiaClockSolid,
  LiaCogSolid,
  LiaCopySolid,
  LiaDownloadSolid,
  LiaEllipsisHSolid,
  LiaExclamationCircleSolid,
  LiaExternalLinkAltSolid,
  LiaEyeSolid,
  LiaHomeSolid,
  LiaInboxSolid,
  LiaInfoCircleSolid,
  LiaLinkSolid,
  LiaLockSolid,
  LiaMapMarkerAltSolid,
  LiaMinusSolid,
  LiaMoonSolid,
  LiaPauseSolid,
  LiaPenSolid,
  LiaPlaySolid,
  LiaPlusSolid,
  LiaRedoAltSolid,
  LiaSearchSolid,
  LiaShareAltSolid,
  LiaSignOutAltSolid,
  LiaSlidersHSolid,
  LiaSpinnerSolid,
  LiaSunSolid,
  LiaTimesSolid,
  LiaTrashAltSolid,
  LiaUndoSolid,
  LiaUploadSolid,
  LiaUserSolid,
  LiaUsersSolid,
} from 'react-icons/lia';

/**
 * The one icon set: Line Awesome via react-icons/lia. Add new icons to this map by semantic name and use
 * <Icon name="..." /> everywhere. Never import another icon library or hand-draw SVG icons.
 */
const icons = {
  add: LiaPlusSolid,
  'arrow-left': LiaArrowLeftSolid,
  calendar: LiaCalendarSolid,
  check: LiaCheckSolid,
  chevron: LiaChevronRightSolid,
  'chevron-down': LiaChevronDownSolid,
  'chevron-left': LiaChevronLeftSolid,
  'chevron-up': LiaChevronUpSolid,
  clock: LiaClockSolid,
  close: LiaTimesSolid,
  copy: LiaCopySolid,
  download: LiaDownloadSolid,
  edit: LiaPenSolid,
  empty: LiaInboxSolid,
  error: LiaExclamationCircleSolid,
  'external-link': LiaExternalLinkAltSolid,
  eye: LiaEyeSolid,
  filter: LiaSlidersHSolid,
  home: LiaHomeSolid,
  info: LiaInfoCircleSolid,
  link: LiaLinkSolid,
  lock: LiaLockSolid,
  logout: LiaSignOutAltSolid,
  menu: LiaBarsSolid,
  minus: LiaMinusSolid,
  moon: LiaMoonSolid,
  more: LiaEllipsisHSolid,
  pause: LiaPauseSolid,
  pin: LiaMapMarkerAltSolid,
  play: LiaPlaySolid,
  refresh: LiaRedoAltSolid,
  search: LiaSearchSolid,
  settings: LiaCogSolid,
  share: LiaShareAltSolid,
  spinner: LiaSpinnerSolid,
  sun: LiaSunSolid,
  trash: LiaTrashAltSolid,
  undo: LiaUndoSolid,
  upload: LiaUploadSolid,
  user: LiaUserSolid,
  users: LiaUsersSolid,
} satisfies Record<string, IconType>;

export type IconName = keyof typeof icons;

interface IconProps {
  name: IconName;
  /** 16–20 in UI chrome, 18 inside wells. */
  size?: number;
  className?: string;
  /** Only set when the icon is the only content of a control; otherwise it is decorative. */
  label?: string;
}

export function Icon({ name, size = 18, className = '', label }: IconProps) {
  const Glyph = icons[name];
  return label ? (
    <Glyph size={size} className={className} role="img" aria-label={label} />
  ) : (
    <Glyph size={size} className={className} aria-hidden="true" focusable="false" />
  );
}
