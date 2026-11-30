import { router } from "expo-router";
import { useState } from "react";
import { Alert, Pressable, ScrollView, SectionList, View } from "react-native";
import { Stagger } from "@/components/Stagger";
import { Icon, type IconName } from "@/components/Icon";
import { StackHeader } from "@/components/StackHeader";
import { Button, Chip, Divider, Empty, Failed, Press, Skeleton, T } from "@/components/ui";
import { errorDetail } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { appRoute } from "@/lib/links";
import {
  categoryLabels,
  groupNotifications,
  type NotificationCategory,
  type NotificationStack,
  notificationCategory,
  useMarkRead,
  useNotifications,
} from "@/lib/notifications";
import { type RepRequest, useRepAnswer, useRepRequests } from "@/lib/reps";
import type { AppNotification, NotificationKind } from "@/lib/types";
import { useTheme } from "@/theme";

const ICON: Record<NotificationKind, IconName> = {
  "notice.published": "pin",
  "class.changed": "swap",
  "assignment.opened": "clipboard",
  "assignment.due_soon": "clock",
  "grades.released": "chart",
  "feed.comment": "chat",
  "moderation.action": "pin",
  "resource.shared": "file",
  "account.correction": "user",
  "event.update": "calendar",
  "class.rep": "people",
  "class.reminder": "clock",
  "message.direct": "chat",
  "sync.update": "refresh",
};

type Filter = "all" | "unread" | NotificationCategory;

export default function Notifications() {
  const p = useTheme();
  const query = useNotifications();
  const markRead = useMarkRead();
  const items = query.data?.items ?? [];
  const unread = query.data?.unread ?? 0;
  const anyRep = items.some((n) => n.kind === "class.rep");
  const repRequests = useRepRequests(anyRep).data ?? [];
  const [filter, setFilter] = useState<Filter>("all");

  function open(n: AppNotification) {
    if (!n.read) markRead([n.id]).catch(() => {});
    const route = appRoute(n.link);
    if (route) router.push(route);
  }

  // Only the kinds this person actually has get a filter chip.
  const present = new Set(items.map((n) => notificationCategory(n.kind)));
  const categories = (Object.keys(categoryLabels) as NotificationCategory[]).filter((c) => present.has(c));
  const visible = items.filter((n) =>
    filter === "all" ? true : filter === "unread" ? !n.read : notificationCategory(n.kind) === filter,
  );
  const sections = groupNotifications(visible).map((d) => ({ title: d.title, data: d.stacks }));
  const filters: { key: Filter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "unread", label: unread ? `Unread (${unread})` : "Unread" },
    ...categories.map((c) => ({ key: c as Filter, label: categoryLabels[c] })),
  ];

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <StackHeader
        title="Notifications"
        subtitle={unread ? `${unread} unread` : "All caught up"}
        actions={
          unread ? (
            <Pressable accessibilityRole="button" onPress={() => markRead()} hitSlop={10} style={{ paddingHorizontal: 12, minHeight: 44, justifyContent: "center" }}>
              <T variant="calloutStrong" tone="accentInk">
                Mark all read
              </T>
            </Pressable>
          ) : null
        }
      />
      {query.isPending ? (
        <View style={{ padding: 16 }}>
          <Skeleton height={300} />
        </View>
      ) : query.isError && !query.data ? (
        <Failed onRetry={() => query.refetch()} />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(s) => s.key}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingBottom: 40 }}
          ItemSeparatorComponent={() => <Divider inset={72} />}
          onRefresh={() => query.refetch()}
          refreshing={query.isRefetching}
          ListHeaderComponent={
            items.length > 0 ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                accessibilityRole="tablist"
                contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 10 }}
              >
                {filters.map((f) => (
                  <Chip key={f.key} label={f.label} on={filter === f.key} onPress={() => setFilter(f.key)} />
                ))}
              </ScrollView>
            ) : undefined
          }
          renderSectionHeader={({ section }) => (
            <T variant="headline" accessibilityRole="header" style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 6 }}>
              {section.title}
            </T>
          )}
          ListEmptyComponent={
            items.length === 0 ? (
              <Empty icon="bell" title="Nothing yet" body="Room changes, new notices, coursework and marks show up here." />
            ) : (
              <Empty
                icon="bell"
                title={filter === "unread" ? "No unread notifications" : "Nothing here"}
                body="Try another filter."
                action={<Button label="Show all" variant="secondary" onPress={() => setFilter("all")} style={{ marginTop: 6 }} />}
              />
            )
          }
          renderItem={({ item, index }) => (
            <Stagger index={index}>
              <StackRow stack={item} onOpen={open} repRequests={repRequests} />
            </Stagger>
          )}
        />
      )}
    </View>
  );
}

/** The newest notification from one source, with its older repeats folded underneath. */
function StackRow({ stack, onOpen, repRequests }: { stack: NotificationStack; onOpen: (n: AppNotification) => void; repRequests: RepRequest[] }) {
  const p = useTheme();
  const [open, setOpen] = useState(false);
  const n = stack.latest;
  const more = stack.older.length;
  const olderUnread = stack.unread - (n.read ? 0 : 1);
  return (
    <View>
      <Row n={n} onOpen={onOpen}>
        {n.kind === "class.rep" ? <RepButtons link={n.link} requests={repRequests} /> : null}
      </Row>
      {more > 0 ? (
        <Press
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((v) => !v)}
          style={{ marginLeft: 70, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 6, alignSelf: "flex-start", paddingRight: 12 }}
        >
          <T variant="calloutStrong" tone="accentInk">
            {open ? "Hide" : `${more} more like this`}
          </T>
          {!open && olderUnread > 0 ? (
            <T variant="callout" tone="ink3">
              · {olderUnread} unread
            </T>
          ) : null}
          <View style={{ transform: [{ rotate: open ? "-90deg" : "90deg" }] }}>
            <Icon name="chevron" size={14} color={p.accentInk} />
          </View>
        </Press>
      ) : null}
      {open ? stack.older.map((o) => <Row key={o.id} n={o} onOpen={onOpen} compact />) : null}
    </View>
  );
}

function Row({ n, onOpen, compact = false, children }: { n: AppNotification; onOpen: (n: AppNotification) => void; compact?: boolean; children?: React.ReactNode }) {
  const p = useTheme();
  const linked = appRoute(n.link) !== null;
  return (
    <Press
      scaleTo={0.99}
      accessibilityRole={linked ? "button" : undefined}
      accessibilityLabel={`${n.read ? "" : "Unread. "}${n.title}. ${n.body}. ${relativeTime(n.created_at)}`}
      onPress={() => onOpen(n)}
      style={{
        flexDirection: "row",
        gap: 14,
        paddingVertical: compact ? 10 : 14,
        paddingHorizontal: 16,
        backgroundColor: n.read ? "transparent" : p.surface,
      }}
    >
      {compact ? (
        <View style={{ width: 40 }} />
      ) : (
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: n.read ? p.fill : p.accentSoft, alignItems: "center", justifyContent: "center" }}>
          <Icon name={ICON[n.kind] ?? "bell"} size={19} color={n.read ? p.ink3 : p.accentInk} />
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
          <T variant={n.read ? (compact ? "callout" : "body") : compact ? "calloutStrong" : "bodyStrong"} style={{ flex: 1 }}>
            {n.title}
          </T>
          <T variant="caption" tone="ink3" style={{ fontWeight: "400" }}>
            {relativeTime(n.created_at)}
          </T>
        </View>
        {n.body ? (
          <T variant="callout" tone="ink2" numberOfLines={compact ? 2 : 3}>
            {n.body}
          </T>
        ) : null}
        {children}
        {!linked && n.link ? (
          <T variant="caption" tone="ink3" style={{ fontWeight: "400", marginTop: 2 }}>
            Open on the CampusVerse website
          </T>
        ) : null}
      </View>
      {!n.read ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: p.accent, marginTop: 8 }} /> : null}
    </Press>
  );
}

/** A CR/GR request's Approve / Decline (or "Did you know?") buttons, right on its notification. */
function RepButtons({ link, requests }: { link: string; requests: RepRequest[] }) {
  const id = Number(/request-(\d+)/.exec(link)?.[1]);
  const r = requests.find((x) => x.id === id);
  const answer = useRepAnswer();
  if (!r || !(r.can_decide || r.can_reply)) return null;
  const go = (kind: "decide" | "reply", yes: boolean) =>
    answer.mutate({ id: r.id, kind, yes, version: r.version }, { onError: (err) => Alert.alert("That didn't work", errorDetail(err, "Try again.")) });
  return (
    <View style={{ flexDirection: "row", gap: 8, marginTop: 8 }}>
      {r.can_decide ? (
        <>
          <Button label="Approve" style={{ flex: 1, minHeight: 44 }} disabled={answer.isPending} onPress={() => go("decide", true)} />
          <Button label="Decline" variant="secondary" style={{ flex: 1, minHeight: 44 }} disabled={answer.isPending} onPress={() => go("decide", false)} />
        </>
      ) : (
        <>
          <Button label="Yes, I knew" style={{ flex: 1, minHeight: 44 }} disabled={answer.isPending} onPress={() => go("reply", true)} />
          <Button label="No, undo it" variant="danger" style={{ flex: 1, minHeight: 44 }} disabled={answer.isPending} onPress={() => go("reply", false)} />
        </>
      )}
    </View>
  );
}
