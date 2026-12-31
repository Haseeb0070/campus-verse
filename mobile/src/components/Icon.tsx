import type { ComponentType } from "react";
import { Platform } from "react-native";
import type { IconProps } from "phosphor-react-native";
import { ArrowBendUpLeftIcon } from "phosphor-react-native/src/icons/ArrowBendUpLeft";
import { ArrowClockwiseIcon } from "phosphor-react-native/src/icons/ArrowClockwise";
import { ArrowsLeftRightIcon } from "phosphor-react-native/src/icons/ArrowsLeftRight";
import { CopyIcon } from "phosphor-react-native/src/icons/Copy";
import { BankIcon } from "phosphor-react-native/src/icons/Bank";
import { BellIcon } from "phosphor-react-native/src/icons/Bell";
import { BellSlashIcon } from "phosphor-react-native/src/icons/BellSlash";
import { BooksIcon } from "phosphor-react-native/src/icons/Books";
import { CalendarBlankIcon } from "phosphor-react-native/src/icons/CalendarBlank";
import { CalendarDotsIcon } from "phosphor-react-native/src/icons/CalendarDots";
import { CaretLeftIcon } from "phosphor-react-native/src/icons/CaretLeft";
import { CaretRightIcon } from "phosphor-react-native/src/icons/CaretRight";
import { ChartBarIcon } from "phosphor-react-native/src/icons/ChartBar";
import { ChartLineUpIcon } from "phosphor-react-native/src/icons/ChartLineUp";
import { ChatCircleIcon } from "phosphor-react-native/src/icons/ChatCircle";
import { ChatsCircleIcon } from "phosphor-react-native/src/icons/ChatsCircle";
import { CheckIcon } from "phosphor-react-native/src/icons/Check";
import { ChecksIcon } from "phosphor-react-native/src/icons/Checks";
import { ClipboardTextIcon } from "phosphor-react-native/src/icons/ClipboardText";
import { ClockIcon } from "phosphor-react-native/src/icons/Clock";
import { CompassIcon } from "phosphor-react-native/src/icons/Compass";
import { DotsThreeIcon } from "phosphor-react-native/src/icons/DotsThree";
import { DownloadSimpleIcon } from "phosphor-react-native/src/icons/DownloadSimple";
import { EyeIcon } from "phosphor-react-native/src/icons/Eye";
import { EyeSlashIcon } from "phosphor-react-native/src/icons/EyeSlash";
import { FileTextIcon } from "phosphor-react-native/src/icons/FileText";
import { FlagIcon } from "phosphor-react-native/src/icons/Flag";
import { HeartIcon } from "phosphor-react-native/src/icons/Heart";
import { HouseIcon } from "phosphor-react-native/src/icons/House";
import { LinkIcon } from "phosphor-react-native/src/icons/Link";
import { ListChecksIcon } from "phosphor-react-native/src/icons/ListChecks";
import { MagnifyingGlassIcon } from "phosphor-react-native/src/icons/MagnifyingGlass";
import { MapPinIcon } from "phosphor-react-native/src/icons/MapPin";
import { MegaphoneSimpleIcon } from "phosphor-react-native/src/icons/MegaphoneSimple";
import { MinusIcon } from "phosphor-react-native/src/icons/Minus";
import { MoonIcon } from "phosphor-react-native/src/icons/Moon";
import { PaperPlaneRightIcon } from "phosphor-react-native/src/icons/PaperPlaneRight";
import { PaperclipIcon } from "phosphor-react-native/src/icons/Paperclip";
import { ProhibitIcon } from "phosphor-react-native/src/icons/Prohibit";
import { PencilSimpleIcon } from "phosphor-react-native/src/icons/PencilSimple";
import { PlusIcon } from "phosphor-react-native/src/icons/Plus";
import { PulseIcon } from "phosphor-react-native/src/icons/Pulse";
import { PushPinIcon } from "phosphor-react-native/src/icons/PushPin";
import { ShieldCheckIcon } from "phosphor-react-native/src/icons/ShieldCheck";
import { SignOutIcon } from "phosphor-react-native/src/icons/SignOut";
import { StarIcon } from "phosphor-react-native/src/icons/Star";
import { SunIcon } from "phosphor-react-native/src/icons/Sun";
import { TrashIcon } from "phosphor-react-native/src/icons/Trash";
import { UserIcon } from "phosphor-react-native/src/icons/User";
import { UserCircleIcon } from "phosphor-react-native/src/icons/UserCircle";
import { UsersThreeIcon } from "phosphor-react-native/src/icons/UsersThree";
import { XIcon } from "phosphor-react-native/src/icons/X";

/*
 * The app's icons: Phosphor (phosphor.app, MIT), one drawn family in matching weights, the same
 * set the website uses. Regular for lines of text and buttons; fill for the tab you're on and for
 * the white glyph inside a coloured tile. Each icon is imported from its own file, so the app
 * carries only the icons it uses. Icons are decoration: their buttons carry the label.
 */

const hidden =
  Platform.OS === "web"
    ? ({ "aria-hidden": true } as object)
    : { accessibilityElementsHidden: true, importantForAccessibility: "no-hide-descendants" as const };

const glyphs = {
  home: HouseIcon,
  calendar: CalendarBlankIcon,
  calendarDots: CalendarDotsIcon,
  chat: ChatCircleIcon,
  chats: ChatsCircleIcon,
  pin: PushPinIcon,
  megaphone: MegaphoneSimpleIcon,
  clipboard: ClipboardTextIcon,
  search: MagnifyingGlassIcon,
  bell: BellIcon,
  clock: ClockIcon,
  location: MapPinIcon,
  swap: ArrowsLeftRightIcon,
  back: CaretLeftIcon,
  chevron: CaretRightIcon,
  close: XIcon,
  more: DotsThreeIcon,
  eye: EyeIcon,
  eyeOff: EyeSlashIcon,
  attach: PaperclipIcon,
  send: PaperPlaneRightIcon,
  check: CheckIcon,
  checklist: ListChecksIcon,
  file: FileTextIcon,
  books: BooksIcon,
  plus: PlusIcon,
  minus: MinusIcon,
  link: LinkIcon,
  download: DownloadSimpleIcon,
  people: UsersThreeIcon,
  user: UserIcon,
  userCircle: UserCircleIcon,
  shield: ShieldCheckIcon,
  compass: CompassIcon,
  moon: MoonIcon,
  sun: SunIcon,
  logout: SignOutIcon,
  chart: ChartBarIcon,
  chartUp: ChartLineUpIcon,
  online: PulseIcon,
  trash: TrashIcon,
  mute: BellSlashIcon,
  arch: BankIcon,
  refresh: ArrowClockwiseIcon,
  pencil: PencilSimpleIcon,
  star: StarIcon,
  heart: HeartIcon,
  flag: FlagIcon,
  reply: ArrowBendUpLeftIcon,
  copy: CopyIcon,
  checks: ChecksIcon,
  block: ProhibitIcon,
} satisfies Record<string, ComponentType<IconProps>>;

export type IconName = keyof typeof glyphs;
export type IconWeight = "regular" | "bold" | "fill" | "duotone";

export function Icon({
  name,
  size = 20,
  color,
  weight = "regular",
  fill,
}: {
  name: IconName;
  size?: number;
  color: string;
  weight?: IconWeight;
  /** A solid shape (a liked heart): any colour but "none" draws the filled glyph in it. */
  fill?: string;
}) {
  const Glyph = glyphs[name];
  const solid = fill !== undefined && fill !== "none";
  return <Glyph size={size} color={solid ? fill : color} weight={solid ? "fill" : weight} {...hidden} />;
}
