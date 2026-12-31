import type { BottomTabBarProps } from "expo-router/tabs";
import { router, Tabs } from "expo-router";
import { Fragment } from "react";
import * as Haptics from "expo-haptics";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useReducedMotion, ZoomIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, type IconName } from "@/components/Icon";
import { useUnreadTotal } from "@/lib/chat";
import { useModerationSummary } from "@/lib/feed";
import { tourTapped, useTourTarget } from "@/components/Tour";
import { useMe } from "@/lib/queries";
import { useRepRequests } from "@/lib/reps";
import { font, useTheme } from "@/theme";

const TABS: { name: string; label: string; icon: IconName }[] = [
  { name: "index", label: "Today", icon: "home" },
  { name: "timetable", label: "Timetable", icon: "calendar" },
  { name: "chat", label: "Chat", icon: "chat" },
  { name: "notices", label: "Notices", icon: "megaphone" },
  { name: "work", label: "Work", icon: "clipboard" },
  // Everything else (notices, feed, calendar, resources, progress, requests, Manage, settings).
  { name: "more", label: "More", icon: "more" },
];

export default function TabsLayout() {
  const reduced = useReducedMotion();
  return (
    <Tabs
      // A soft cross-fade between tabs instead of a hard cut; each tab page then settles in
      // (components/Screen.tsx). With Reduce Motion on, tabs switch at once.
      screenOptions={{
        headerShown: false,
        animation: reduced ? "none" : "fade",
        transitionSpec: { animation: "timing", config: { duration: 220 } },
      }}
      tabBar={(props) => <TabBar {...props} />}
    >
      {TABS.map((t) => (
        <Tabs.Screen key={t.name} name={t.name} options={{ title: t.label }} />
      ))}
    </Tabs>
  );
}

/** The design's deep green bar: rounded on top, the current tab's icon on an accent pill. */
function TabBar({ state, navigateToTab }: BottomTabBarProps) {
  const p = useTheme();
  const insets = useSafeAreaInsets();
  const unread = useUnreadTotal();
  // Timetable and Work are about one's own classes: staff with none (an admin who doesn't teach)
  // don't get tabs that could only ever be empty.
  const me = useMe().data;
  const hasClasses = !me || me.kind !== "staff" || me.sections.length > 0;
  // More shows a badge when something in it waits for this person.
  const waiting = (useRepRequests().data ?? []).filter((r) => r.can_decide || r.can_reply).length;
  const moreBadge = waiting + (useModerationSummary().data?.open ?? 0);
  // Admins and coordinators without classes get Manage as their fifth tab (it opens the Manage
  // screens, which sit outside the tabs).
  const manageLabel = me?.roles.includes("institution_admin") ? "Manage" : me?.roles.includes("department_coordinator") ? "Department" : null;
  const showManage = !hasClasses && manageLabel !== null;

  return (
    <View
      accessibilityRole="tablist"
      style={{
        flexDirection: "row",
        backgroundColor: p.side,
        paddingTop: 6,
        paddingHorizontal: 8,
        // Above the phone's own navigation: the gesture handle, or the three buttons, whichever it has.
        paddingBottom: Math.max(insets.bottom, 10),
        borderTopLeftRadius: 22,
        borderTopRightRadius: 22,
      }}
    >
      {state.routes.map((route, index) => {
        const tab = TABS.find((t) => t.name === route.name);
        if (!tab) return null;
        // With classes: Today, Timetable, Chat, Work, More (Notices sits in More). Without (an
        // admin who doesn't teach): Today, Chat, Notices, Manage, More.
        if (hasClasses ? tab.name === "notices" : tab.name === "timetable" || tab.name === "work") return null;
        // A hidden tab that's open (Notices, reached from More) lights up More, so you can see
        // where you are and tap More to go back.
        const hiddenOpen = hasClasses && state.routes[state.index]?.name === "notices";
        const focused = state.index === index || (hiddenOpen && tab.name === "more");
        const badge = tab.name === "chat" && unread > 0 ? unread : tab.name === "more" ? moreBadge : 0;
        return (
          <Fragment key={route.key}>
          {tab.name === "more" && showManage ? (
            <TourSpot id="tab:manage">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={manageLabel!}
              onPress={() => {
                if (Platform.OS !== "web") Haptics.selectionAsync().catch(() => {});
                tourTapped("tab:manage");
                router.push("/manage");
              }}
              style={{ flex: 1, alignItems: "center", gap: 4, paddingTop: 8, paddingBottom: 4, minHeight: 52 }}
            >
              <View style={{ width: 56, height: 32, alignItems: "center", justifyContent: "center" }}>
                <Icon name="arch" size={22} color={p.onSideMuted} />
              </View>
              <Text style={{ fontFamily: font.medium, fontSize: 11, color: p.onSideMuted }}>{manageLabel}</Text>
            </Pressable>
            </TourSpot>
          ) : null}
          <TourSpot id={`tab:${tab.name}`}>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={badge ? `${tab.label}, ${badge} unread` : tab.label}
            onPress={() => {
              tourTapped(`tab:${tab.name}`);
              if (state.index === index) return; // More still opens when it is only lit up for Notices
              if (Platform.OS !== "web") Haptics.selectionAsync().catch(() => {});
              navigateToTab(route.key);
            }}
            style={{ flex: 1, alignItems: "center", gap: 4, paddingTop: 8, paddingBottom: 4, minHeight: 52 }}
          >
            <View style={{ width: 56, height: 32, alignItems: "center", justifyContent: "center" }}>
              {/* The pill is its own view, mounted on the tab that's chosen: Android drops the rounded
                  corners of a view whose background changes after it first draws, which left a square. */}
              {focused ? (
                <Animated.View
                  key={p.active}
                  entering={ZoomIn.springify().damping(18).stiffness(260)}
                  style={[StyleSheet.absoluteFill, { borderRadius: 16, borderCurve: "continuous", backgroundColor: p.active }]}
                />
              ) : null}
              {/* Above the pill: on the web the pill's entering animation stacks it over the icon. */}
              <View style={{ zIndex: 1 }}>
                <Icon name={tab.icon} size={22} color={focused ? p.onActive : p.onSideMuted} weight={focused ? "fill" : "regular"} />
              </View>
              {badge ? (
                <View
                  style={{
                    position: "absolute",
                    top: -4,
                    right: 4,
                    minWidth: 18,
                    height: 18,
                    borderRadius: 9,
                    paddingHorizontal: 5,
                    backgroundColor: focused ? p.onActive : p.accent,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 2,
                    borderColor: p.side,
                  }}
                >
                  <Text style={{ fontFamily: font.bold, fontSize: 10, color: focused ? p.active : p.onAccent }}>
                    {badge > 99 ? "99+" : badge}
                  </Text>
                </View>
              ) : null}
            </View>
            <Text
              style={{
                fontFamily: focused ? font.bold : font.medium,
                fontSize: 11,
                color: focused ? p.onSide : p.onSideMuted,
              }}
            >
              {tab.label}
            </Text>
          </Pressable>
          </TourSpot>
          </Fragment>
        );
      })}
    </View>
  );
}

/** A tab the guided tour can point at. */
function TourSpot({ id, children }: { id: string; children: React.ReactNode }) {
  const ref = useTourTarget(id);
  return (
    <View ref={ref} collapsable={false} style={{ flex: 1 }}>
      {children}
    </View>
  );
}
