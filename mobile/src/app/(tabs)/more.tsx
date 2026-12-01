import { router, type Href } from "expo-router";
import { View } from "react-native";
import { type IconName } from "@/components/Icon";
import { HeaderActions, Screen } from "@/components/Screen";
import { Stagger } from "@/components/Stagger";
import type { TileTone } from "@/components/Tile";
import { TileGrid } from "@/components/TileGrid";
import { useTour } from "@/components/Tour";
import { T } from "@/components/ui";
import { useModerationSummary } from "@/lib/feed";
import { useMe } from "@/lib/queries";
import { useRepRequests, useRepsMine } from "@/lib/reps";

type Item = { icon: IconName; label: string; detail: string; href: Href; badge?: number; onPress?: () => void };

/** Everything that isn't a tab, in one place: the More tab in the bottom bar. */
export default function More() {
  const me = useMe().data;
  const tour = useTour();
  const reps = useRepsMine(!!me && me.kind !== "staff").data;
  const moderation = useModerationSummary().data;
  const teaches = !!me?.sections.some((s) => s.teaching);
  const isRep = Object.keys(reps?.sections ?? {}).length > 0;
  const waiting = (useRepRequests().data ?? []).filter((r) => r.can_decide || r.can_reply).length;
  const hasClasses = !me || me.kind !== "staff" || me.sections.length > 0;
  const isAdmin = !!me?.roles.includes("institution_admin");
  const coordinates = !!me?.roles.includes("department_coordinator");

  const campus: Item[] = [
    // Notices is its own tab for admins without classes; for everyone else it lives here.
    ...(hasClasses ? [{ icon: "megaphone" as const, label: "Notices", detail: "From your teachers, department and campus", href: "/notices" as Href }] : []),
    { icon: "chats", label: "Feed", detail: "Posts and questions from your campus", href: "/feed" },
    { icon: "calendarDots", label: "Calendar", detail: "Events, exams and holidays", href: "/calendar" },
    { icon: "books", label: "Resources", detail: "Slides, notes and readings", href: "/resources" },
    { icon: "search", label: "Search", detail: "People, messages, notices and work", href: "/search" },
  ];
  const study: Item[] = [
    ...(me?.kind === "student"
      ? [{ icon: "chartUp" as const, label: "Marks and attendance", detail: "Your progress in every subject", href: "/progress" as Href }]
      : []),
    ...(teaches ? [{ icon: "people" as const, label: "Your subjects", detail: "Rosters, CR and GR", href: "/subjects" as Href }] : []),
    ...(me?.institution?.attendance_enabled && (teaches || isRep)
      ? [{ icon: "checklist" as const, label: "Take attendance", detail: "Mark a class present, late or absent", href: "/attendance" as Href }]
      : []),
    ...(teaches || isRep
      ? [{ icon: "swap" as const, label: "Class requests", detail: "Cancel or shift on CR and GR call", href: "/requests" as Href, badge: waiting }]
      : []),
  ];
  const admin: Item[] = [
    ...(moderation?.can_moderate
      ? [{ icon: "flag" as const, label: "Moderation", detail: "Reported posts and comments", href: "/moderation" as Href, badge: moderation.open }]
      : []),
    ...(isAdmin || coordinates
      ? [{ icon: "arch" as const, label: isAdmin ? "Manage" : "Department", detail: "People, courses, sections and reports", href: "/manage" as Href }]
      : []),
  ];
  const you: Item[] = [
    { icon: "bell", label: "Notifications", detail: "Everything that happened", href: "/notifications" },
    { icon: "userCircle", label: "Profile and settings", detail: "Light or dark, notifications, your name", href: "/profile" },
    { icon: "shield", label: "Account and security", detail: "Password and two-step sign-in", href: "/security" },
    { icon: "compass", label: "Guided tour", detail: "A step-by-step look at everything here", href: "/more", onPress: () => tour.start() },
  ];
  const groups: [string, TileTone, Item[]][] = [
    ["Campus", "campus", campus],
    ["Study", "study", study],
    ["Administration", "admin", admin],
    ["You", "you", you],
  ];

  return (
    <Screen title="More" actions={<HeaderActions profile />} verse={false}>
      <View style={{ paddingHorizontal: 16, gap: 24, paddingBottom: 24 }}>
        {groups
          .filter(([, , items]) => items.length > 0)
          .map(([title, tone, items], g) => (
            <Stagger key={title} index={g}>
              <View style={{ gap: 10 }}>
                <T variant="eyebrow" tone="ink2" style={{ paddingHorizontal: 4, textTransform: "uppercase" }}>
                  {title}
                </T>
                <TileGrid
                  tone={tone}
                  items={items.map((item) => ({
                    key: item.label,
                    icon: item.icon,
                    label: item.label,
                    detail: item.detail,
                    badge: item.badge,
                    tourKey: `more:${String(item.href)}`,
                    onPress: () => (item.onPress ? item.onPress() : router.push(item.href)),
                  }))}
                />
              </View>
            </Stagger>
          ))}
      </View>
    </Screen>
  );
}
