import { View } from "react-native";
import { Icon, type IconName } from "@/components/Icon";
import { useTheme } from "@/theme";

/*
 * An icon in a solid coloured tile with a white glyph, as in iOS Settings. Colour follows the
 * section a row belongs to, not the row, so a list reads as a few calm groups rather than a
 * rainbow: the college's accent for campus things, its second colour for study, indigo for
 * running the place, gray for your own account.
 */

export type TileTone = "campus" | "study" | "admin" | "you";

export function Tile({ icon, tone, size = 30 }: { icon: IconName; tone: TileTone; size?: number }) {
  const p = useTheme();
  const bg = { campus: p.accent, study: p.accentInk, admin: "#5856d6", you: p.mode === "dark" ? "#636366" : "#8e8e93" }[tone];
  const ink = tone === "campus" ? p.onAccent : "#ffffff";
  return (
    <View style={{ width: size, height: size, borderRadius: Math.round(size * 0.27), backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
      <Icon name={icon} size={Math.round(size * 0.6)} color={ink} weight="fill" />
    </View>
  );
}
