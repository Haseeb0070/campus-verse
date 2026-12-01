import type { SVGProps } from "react";
import {
  ArrowBendUpLeftIcon,
  BooksIcon,
  BuildingsIcon,
  CalendarBlankIcon,
  CalendarDotsIcon,
  CaretDownIcon,
  CaretLeftIcon,
  CaretRightIcon,
  ChartLineUpIcon,
  ChatCircleIcon,
  ChatsCircleIcon,
  ChecksIcon as PhChecksIcon,
  ClipboardTextIcon,
  DotsThreeIcon,
  FileTextIcon,
  FlagIcon as PhFlagIcon,
  LinkIcon as PhLinkIcon,
  ListChecksIcon,
  MagnifyingGlassIcon,
  MegaphoneSimpleIcon,
  MoonIcon as PhMoonIcon,
  BellIcon as PhBellIcon,
  PaperPlaneRightIcon,
  ProhibitIcon,
  PaperclipIcon as PhPaperclipIcon,
  PushPinIcon,
  ShieldCheckIcon,
  SidebarSimpleIcon,
  SignOutIcon as PhSignOutIcon,
  SunIcon,
  TrashIcon as PhTrashIcon,
  UserIcon,
  UsersThreeIcon,
  VideoCameraIcon,
  XIcon,
} from "@phosphor-icons/react/dist/ssr";
import type { Icon as PhosphorIcon, IconWeight } from "@phosphor-icons/react";

/*
 * The website's icons: Phosphor (phosphor.app, MIT), the same family the phone app uses, so the
 * two look like one product. Each icon is drawn twice, regular and filled, stacked: inside the
 * current page's link (aria-current="page") the filled one shows, as in the app's tab bar and in
 * iOS. `weight` pins one weight instead (duotone for the big greeting and status icons).
 * The names are the ones the screens already use.
 */

type IconProps = SVGProps<SVGSVGElement> & { weight?: IconWeight };

function make(Glyph: PhosphorIcon, name: string) {
  function Icon({ className = "", weight, ...rest }: IconProps) {
    if (weight) return <Glyph weight={weight} className={className} aria-hidden="true" {...(rest as object)} />;
    return (
      <span className={`cv-icon ${className}`} aria-hidden="true">
        <Glyph weight="regular" className="cv-icon-line" />
        <Glyph weight="fill" className="cv-icon-fill" />
      </span>
    );
  }
  Icon.displayName = name;
  return Icon;
}

export const TodayIcon = make(SunIcon, "TodayIcon");
export const MoonIcon = make(PhMoonIcon, "MoonIcon");
export const TimetableIcon = make(CalendarBlankIcon, "TimetableIcon");
export const NoticesIcon = make(MegaphoneSimpleIcon, "NoticesIcon");
export const ChatIcon = make(ChatCircleIcon, "ChatIcon");
export const FeedIcon = make(ChatsCircleIcon, "FeedIcon");
export const FlagIcon = make(PhFlagIcon, "FlagIcon");
export const ManageIcon = make(ShieldCheckIcon, "ManageIcon");
export const PlatformIcon = make(BuildingsIcon, "PlatformIcon");
export const BellIcon = make(PhBellIcon, "BellIcon");
export const MoreIcon = make(DotsThreeIcon, "MoreIcon");
export const AssignmentsIcon = make(ClipboardTextIcon, "AssignmentsIcon");
export const ChevronDownIcon = make(CaretDownIcon, "ChevronDownIcon");
export const ResourcesIcon = make(BooksIcon, "ResourcesIcon");
export const DocumentIcon = make(FileTextIcon, "DocumentIcon");
export const LinkIcon = make(PhLinkIcon, "LinkIcon");
export const PaperclipIcon = make(PhPaperclipIcon, "PaperclipIcon");
export const SectionsIcon = make(UsersThreeIcon, "SectionsIcon");
export const SendIcon = make(PaperPlaneRightIcon, "SendIcon");
export const SignOutIcon = make(PhSignOutIcon, "SignOutIcon");
export const SidebarIcon = make(SidebarSimpleIcon, "SidebarIcon");
export const ChevronLeftIcon = make(CaretLeftIcon, "ChevronLeftIcon");
export const ChevronRightIcon = make(CaretRightIcon, "ChevronRightIcon");
export const PinIcon = make(PushPinIcon, "PinIcon");
export const ReplyIcon = make(ArrowBendUpLeftIcon, "ReplyIcon");
export const ChecksIcon = make(PhChecksIcon, "ChecksIcon");
export const BlockIcon = make(ProhibitIcon, "BlockIcon");
export const TrashIcon = make(PhTrashIcon, "TrashIcon");
export const VideoIcon = make(VideoCameraIcon, "VideoIcon");
export const CloseIcon = make(XIcon, "CloseIcon");
export const PersonIcon = make(UserIcon, "PersonIcon");
export const CalendarIcon = make(CalendarDotsIcon, "CalendarIcon");
export const ChecklistIcon = make(ListChecksIcon, "ChecklistIcon");
export const ProgressIcon = make(ChartLineUpIcon, "ProgressIcon");
export const SearchIcon = make(MagnifyingGlassIcon, "SearchIcon");

/** The check stays a drawn stroke, so a finished class or an empty to-do list can draw it in
 *  (the .draw animation needs a stroke; Phosphor's shapes are filled outlines). */
export const CheckIcon = ({ className = "", ...p }: SVGProps<SVGSVGElement>) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round"
    strokeLinejoin="round" aria-hidden="true" className={className} {...p}>
    <path d="M5 12.5l4.5 4.5L19 7.5" />
  </svg>
);

/** The CampusVerse logo without its tile: Verse, the guide, in its graduation cap (concept 3 in
 *  docs/brand/logo-concepts). The face takes the text colour, the eyes are cut out so the tile shows
 *  through, and the cap is navy. Keep in step with docs/brand/verse-buddy.svg. */
export function LogoGlyph({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="12 12 42 42" className={className} aria-hidden="true">
      <path fill="currentColor" fillRule="evenodd" d="M18 39a14 14 0 1 0 28 0a14 14 0 1 0-28 0ZM24.8 39a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0ZM34.8 39a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0-4.4 0Z" />
      <g fill="#192840">
        <path d="M32 13 49 20.5 32 28 15 20.5z" />
        <path d="M49 20.5v9" stroke="#192840" strokeWidth={2} strokeLinecap="round" />
        <circle cx="49" cy="31" r="2.2" />
      </g>
    </svg>
  );
}

export function LogoMark({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-[10px] bg-accent text-on-accent ${className}`}
    >
      <LogoGlyph className="size-[78%]" />
    </span>
  );
}

