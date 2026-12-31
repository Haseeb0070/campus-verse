import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Icon } from "@/components/Icon";
import { ConversationRow } from "@/components/conversations";
import { HeaderActions, Screen } from "@/components/Screen";
import { Button, Card, Divider, Empty, Failed, Press, Segmented, Skeleton, T } from "@/components/ui";
import { conversationsKey, useConversations } from "@/lib/chat";
import { useMe } from "@/lib/queries";
import { radius, useTheme } from "@/theme";

type Tab = "sections" | "direct" | "requests";

export default function Chats() {
  const p = useTheme();
  const me = useMe().data;
  const tz = me?.institution?.timezone;
  const query = useConversations();
  const [tab, setTab] = useState<Tab>("sections");

  const all = query.data ?? [];
  const requests = all.filter((c) => c.kind === "direct" && c.request_status === "pending" && !c.requested_by_me);
  const lists: Record<Tab, typeof all> = {
    sections: all.filter((c) => c.kind !== "direct"),
    direct: all.filter((c) => c.kind === "direct" && !requests.includes(c) && c.request_status !== "declined"),
    requests,
  };
  const unread = (t: Tab) => lists[t].reduce((n, c) => n + (c.muted ? 0 : c.unread), 0);
  const list = lists[tab];

  return (
    <View style={{ flex: 1, backgroundColor: p.bg }}>
      <Screen
        title="Chat"
        actions={<HeaderActions />}
        verse={unread("sections") + unread("direct") + unread("requests") ? "curious" : "calm"}
        refreshKeys={[conversationsKey]}
        below={
          <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { key: "sections", label: "Subjects", count: unread("sections") },
                { key: "direct", label: "Direct", count: unread("direct") },
                { key: "requests", label: "Requests", count: requests.length },
              ]}
            />
          </View>
        }
      >
        <View style={{ paddingHorizontal: 16, gap: 16 }}>
          {query.isPending ? (
            <Skeleton height={290} />
          ) : query.isError && !query.data ? (
            <Failed onRetry={() => query.refetch()} />
          ) : list.length === 0 ? (
            <Empty
              guide={false}
              icon="chat"
              title={{ sections: "No subject chats yet", direct: "No direct messages", requests: "No requests" }[tab]}
              body={
                {
                  sections: "When you're enrolled in a subject, its chat appears here.",
                  direct: "Start a one-to-one chat with a classmate or teacher.",
                  requests: "When someone you don't share a chat with messages you, it waits here.",
                }[tab]
              }
              action={
                tab === "direct" ? (
                  <Button label="New message" icon="plus" onPress={() => router.push("/new-chat")} style={{ marginTop: 6 }} />
                ) : undefined
              }
            />
          ) : (
            <Card padded={false}>
              {list.map((c, i) => (
                <View key={c.id}>
                  {i > 0 && <Divider inset={74} />}
                  <ConversationRow c={c} tz={tz} />
                </View>
              ))}
            </Card>
          )}

          {tab === "sections" && list.length > 0 ? (
            <T variant="callout" tone="ink3" style={{ paddingHorizontal: 4 }}>
              Every subject you’re in has its own chat, with your teacher in it.
            </T>
          ) : null}
          {/* Room under the last chat, so the floating button never covers it. */}
          <View style={{ height: 64 }} />
        </View>
      </Screen>
      {/* Always in thumb reach, however long the list of chats gets. Not when Direct is empty:
          the empty screen already has the same button in the middle. */}
      {tab === "direct" && !query.isPending && list.length === 0 ? null : (
      <Press
        accessibilityRole="button"
        accessibilityLabel="New message"
        onPress={() => router.push("/new-chat")}
        style={{
          position: "absolute",
          right: 16,
          bottom: 16,
          minHeight: 52,
          paddingHorizontal: 20,
          borderRadius: radius.pill,
          backgroundColor: p.accent,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          shadowColor: p.shadow,
          shadowOpacity: 0.18,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
          elevation: 4,
        }}
      >
        <Icon name="plus" size={20} color={p.onAccent} />
        <T variant="bodyStrong" style={{ color: p.onAccent }}>
          New message
        </T>
      </Press>
      )}
    </View>
  );
}
