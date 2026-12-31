import { useQueryClient } from "@tanstack/react-query";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  FadeIn,
  FadeInDown,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  ZoomIn,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { changeOf, isOff, place } from "@/components/classes";
import { conversationAvatar } from "@/components/conversations";
import { Sheet } from "@/components/form";
import { Icon } from "@/components/Icon";
import { StackHeader } from "@/components/StackHeader";
import { ChatVerse, PEEK } from "@/components/verse/ChatVerse";
import { Avatar, Button, Failed, IconButton, Press, Skeleton, T } from "@/components/ui";
import { confirm } from "@/lib/confirm";
import { apiFetch, errorDetail, type UploadFile } from "@/lib/api";
import { deleteChat, quoteOf, REACTIONS, setBlocked, useChat, useConversation } from "@/lib/chat";
import { useNow } from "@/lib/now";
import { openFile, pickFiles } from "@/lib/files";
import { fileSize, formatDay, formatTime, todayIn } from "@/lib/format";
import { useMe, useTimetable } from "@/lib/queries";
import type { ChatMessage, Conversation, Reaction, ReplyQuote, StoredFileInfo } from "@/lib/types";
import { font, radius, useTheme } from "@/theme";

export default function Thread() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const conversationId = Number(id);
  const p = useTheme();
  const insets = useSafeAreaInsets();
  const me = useMe().data;
  const tz = me?.institution?.timezone;
  const conv = useConversation(conversationId);
  const chat = useChat(conversationId, me);
  const qc = useQueryClient();
  // The message whose reactions-and-delete sheet is open (long press).
  const [acting, setActing] = useState<ChatMessage | null>(null);
  // The message whose "who reacted" sheet is open (tapping a reaction opens it, never removes it).
  const [reacted, setReacted] = useState<ChatMessage | null>(null);
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [menu, setMenu] = useState(false);

  const c = conv.data;
  const avatar = c ? conversationAvatar(c) : null;
  const subtitle = c
    ? c.kind === "direct"
      ? c.other?.detail || (c.other?.kind === "teacher" ? "Teacher" : "")
      : [c.course_title, chat.typists.length ? null : chat.online ? `${chat.online} online` : null].filter(Boolean).join(" · ")
    : undefined;

  // Newest message from someone else, to mark as read.
  const newest = chat.list.length ? chat.list[chat.list.length - 1] : null;
  useEffect(() => {
    if (newest && newest.id > 0 && newest.sender.id !== me?.id) chat.markRead(newest.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newest?.id]);

  async function toggleMute() {
    if (!c) return;
    try {
      await apiFetch(`/api/chat/conversations/${c.id}/mute`, { method: "POST", body: JSON.stringify({ muted: !c.muted }) });
      qc.invalidateQueries({ queryKey: ["chat"] });
    } catch (err) {
      Alert.alert(c.muted ? "Couldn't unmute" : "Couldn't mute", errorDetail(err, "Try again."));
    }
  }

  async function block(blocked: boolean) {
    if (!c) return;
    try {
      await setBlocked(c.id, blocked);
      qc.invalidateQueries({ queryKey: ["chat"] });
    } catch (err) {
      Alert.alert(blocked ? "Couldn't block" : "Couldn't unblock", errorDetail(err, "Try again."));
    }
  }

  function confirmBlock() {
    if (!c) return;
    const name = c.other?.name ?? "this person";
    setMenu(false);
    const go = () => block(true);
    const text = "They won't be able to message you or start a new chat with you. They aren't told.";
    if (Platform.OS === "web") {
      if (globalThis.confirm?.(`Block ${name}? ${text}`)) go();
      return;
    }
    // After the menu has closed: an alert raised while it closes is dropped on iOS.
    setTimeout(() => {
      Alert.alert(`Block ${name}?`, text, [
        { text: "Cancel", style: "cancel" },
        { text: "Block", style: "destructive", onPress: go },
      ]);
    }, 300);
  }

  function confirmDelete() {
    if (!c) return;
    setMenu(false);
    const go = async () => {
      try {
        await deleteChat(c.id);
        qc.invalidateQueries({ queryKey: ["chat"] });
        router.back();
      } catch (err) {
        Alert.alert("Couldn't delete the chat", errorDetail(err, "Try again."));
      }
    };
    const text = `Its messages are cleared for you only. ${c.other?.name ?? "They"} keeps their copy.`;
    if (Platform.OS === "web") {
      if (globalThis.confirm?.(`Delete this chat? ${text}`)) go();
      return;
    }
    setTimeout(() => {
      Alert.alert("Delete this chat?", text, [
        { text: "Cancel", style: "cancel" },
        { text: "Delete chat", style: "destructive", onPress: go },
      ]);
    }, 300);
  }

  const [answering, setAnswering] = useState<"accept" | "decline" | null>(null);
  async function answer(accept: boolean) {
    if (!c || answering) return;
    if (!accept && !(await confirm({ title: `Decline ${c.other?.name ?? "this request"}?`, message: "They can't message you in this chat. They aren't told.", ok: "Decline", cancel: "Not now", destructive: true }))) return;
    setAnswering(accept ? "accept" : "decline");
    try {
      await apiFetch(`/api/chat/conversations/${c.id}/request/${accept ? "accept" : "decline"}`, { method: "POST" });
      qc.invalidateQueries({ queryKey: ["chat"] });
      if (!accept) router.back();
    } catch (err) {
      Alert.alert("Couldn't answer", errorDetail(err, "Try again."));
    } finally {
      setAnswering(null);
    }
  }

  // Verse, peeking over the composer (components/verse/ChatVerse).
  const verseOn = p.guide.inApp;
  const [draft, setDraft] = useState({ text: "", focused: false });
  const [sent, setSent] = useState(0);
  const [received, setReceived] = useState(0);
  const [away, setAway] = useState(false);
  const [barWidth, setBarWidth] = useState(0);
  const seenNewest = useRef<number | null>(null);
  useEffect(() => {
    if (!newest || newest.id <= 0) return;
    // Not on opening the chat: only messages that arrive while it is open.
    if (seenNewest.current !== null && newest.id > seenNewest.current && newest.sender.id !== me?.id) setReceived((n) => n + 1);
    seenNewest.current = Math.max(seenNewest.current ?? 0, newest.id);
  }, [newest, me?.id]);

  const waitingOnMe = c?.kind === "direct" && c.request_status === "pending" && !c.requested_by_me;
  const declined = c?.request_status === "declined";

  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={{ flex: 1, backgroundColor: p.bg }}
    >
      <StackHeader
        title={c?.title ?? "Chat"}
        subtitle={chat.typists.length ? typingText(chat.typists.map((t) => t.name)) : subtitle}
        leading={avatar ? <Avatar text={avatar.text} color={avatar.color} size={40} /> : null}
        actions={
          c ? (
            <View style={{ flexDirection: "row" }}>
              <IconButton
                icon={c.muted ? "bell" : "mute"}
                label={c.muted ? "Unmute this chat" : "Mute this chat"}
                variant="plain"
                onPress={toggleMute}
              />
              {c.kind === "direct" ? <IconButton icon="more" label="Chat options" variant="plain" onPress={() => setMenu(true)} /> : null}
            </View>
          ) : null
        }
      />

      {c?.kind === "section" && c.section_id ? <NextClassBanner sectionId={c.section_id} tz={tz} /> : null}

      {chat.messages.isPending ? (
        <View style={{ flex: 1, padding: 16, gap: 14, justifyContent: "flex-end" }}>
          <Skeleton height={56} style={{ width: "70%" }} />
          <Skeleton height={44} style={{ width: "55%", alignSelf: "flex-end" }} />
          <Skeleton height={56} style={{ width: "65%" }} />
        </View>
      ) : chat.messages.isError && !chat.messages.data ? (
        <View style={{ flex: 1, justifyContent: "center" }}>
          <Failed onRetry={() => chat.messages.refetch()} />
        </View>
      ) : (
        <Messages
          list={chat.list}
          meId={me?.id}
          tz={tz}
          conv={c}
          onRetry={(m) => chat.send(m.body, m)}
          onActions={setActing}
          onReactions={setReacted}
          onReply={c?.blocked_by_me ? undefined : setReplyTo}
          onLoadOlder={() => chat.messages.hasNextPage && !chat.messages.isFetchingNextPage && chat.messages.fetchNextPage()}
          loadingOlder={chat.messages.isFetchingNextPage}
          reserve={verseOn ? PEEK : 0}
          onAway={setAway}
        />
      )}

      {waitingOnMe ? (
        <View style={[styles.bar, { backgroundColor: p.surface, borderTopColor: p.line, paddingBottom: insets.bottom + 12, gap: 10 }]}>
          <T variant="callout" tone="ink2" style={{ textAlign: "center" }}>
            {c?.other?.name ?? "Someone"} wants to message you. They won’t know you’ve seen this until you answer.
          </T>
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Button label="Decline" variant="secondary" style={{ flex: 1 }} busy={answering === "decline"} onPress={() => answer(false)} />
            <Button label="Accept" style={{ flex: 1 }} busy={answering === "accept"} onPress={() => answer(true)} />
          </View>
        </View>
      ) : c?.blocked_by_me ? (
        <View style={[styles.bar, { backgroundColor: p.surface, borderTopColor: p.line, paddingBottom: insets.bottom + 12, gap: 10 }]}>
          <T variant="callout" tone="ink2" style={{ textAlign: "center" }}>
            You blocked {c.other?.name ?? "this person"}.
          </T>
          <Button label="Unblock" variant="secondary" onPress={() => block(false)} />
        </View>
      ) : declined ? (
        <View style={[styles.bar, { backgroundColor: p.surface, borderTopColor: p.line, paddingBottom: insets.bottom + 12 }]}>
          <T variant="callout" tone="ink3" style={{ textAlign: "center" }}>
            This chat request was declined.
          </T>
        </View>
      ) : (
        <View onLayout={(e) => setBarWidth(e.nativeEvent.layout.width)}>
          {verseOn && barWidth ? (
            <ChatVerse
              width={barWidth}
              focused={draft.focused}
              text={draft.text}
              sent={sent}
              received={received}
              othersTyping={chat.typists.length > 0}
              away={away}
            />
          ) : null}
        <Composer
          placeholder={c ? `Message ${c.title}` : "Message"}
          note={c?.kind === "direct" && c.request_status === "pending" ? "They'll see your messages once they accept." : null}
          onTyping={chat.notifyTyping}
          replyTo={replyTo}
          meId={me?.id}
          onCancelReply={() => setReplyTo(null)}
          onSend={(body, files) => {
            chat.send(body, undefined, files, replyTo);
            setReplyTo(null);
            setSent((n) => n + 1);
          }}
          onDraft={setDraft}
        />
        </View>
      )}
      <MessageActions
        m={acting}
        meId={me?.id}
        canReact={!!acting && !acting.deleted && acting.id > 0 && (c?.request_status ?? "accepted") === "accepted" && !c?.blocked_by_me}
        canDelete={!!acting && !acting.deleted && acting.id > 0 && (acting.sender.id === me?.id || !!c?.is_moderator)}
        onClose={() => setActing(null)}
        onReact={(m, emoji) => chat.react(m, emoji)}
        onReply={c?.blocked_by_me || !acting || acting.deleted || acting.id < 0 || (c?.request_status ?? "accepted") !== "accepted" ? undefined : setReplyTo}
        onDelete={chat.remove}
      />
      <ReactionDetails
        m={reacted}
        meId={me?.id}
        canChange={(c?.request_status ?? "accepted") === "accepted" && !c?.blocked_by_me}
        onClose={() => setReacted(null)}
        onRemove={(m, emoji) => chat.react(m, emoji)}
      />
      <Sheet visible={menu} onClose={() => setMenu(false)} title={c?.other?.name ?? "Chat"}>
        {c?.blocked_by_me ? (
          <Button
            label={`Unblock ${c.other?.name ?? ""}`.trim()}
            icon="block"
            variant="secondary"
            onPress={() => {
              setMenu(false);
              block(false);
            }}
          />
        ) : (
          <Button label={`Block ${c?.other?.name ?? ""}`.trim()} icon="block" variant="danger" onPress={confirmBlock} />
        )}
        <Button label="Delete chat" icon="trash" variant="danger" onPress={confirmDelete} />
      </Sheet>
    </KeyboardAvoidingView>
  );
}

function typingText(names: string[]) {
  const first = names.map((n) => n.split(" ")[0]);
  if (first.length === 1) return `${first[0]} is typing…`;
  if (first.length === 2) return `${first[0]} and ${first[1]} are typing…`;
  return "Several people are typing…";
}

function NextClassBanner({ sectionId, tz }: { sectionId: number; tz?: string }) {
  const p = useTheme();
  const today = todayIn(tz);
  const week = useTimetable(today, 7);
  const now = useNow();
  const next = week.data?.find((o) => o.section_id === sectionId && new Date(o.ends_at).getTime() > now && !isOff(o));
  if (!next) return null;
  const change = changeOf(next, tz);
  const when = next.date === today ? formatTime(next.starts_at, tz) : `${formatDay(next.date, { day: undefined, month: undefined })} ${formatTime(next.starts_at, tz)}`;
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={`Next class ${when}, ${place(next)}${change ? `. ${change.label}` : ""}. Opens the timetable.`}
      onPress={() => router.navigate("/timetable")}
      style={{ flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: 16, marginTop: 12, paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.md, backgroundColor: p.field }}
    >
      <Icon name="clock" size={16} color={p.onField} />
      <T variant="callout" tone="onField" style={{ flex: 1 }} numberOfLines={1}>
        <T variant="calloutStrong" tone="onField" style={{ fontFamily: font.bold }}>
          Next class {when}
        </T>
        {` · ${place(next)}`}
        {change ? ` · ${change.label}` : ""}
      </T>
    </Press>
  );
}

type Row = { type: "message"; m: ChatMessage; first: boolean; last: boolean } | { type: "day"; key: string; label: string };

function Messages({
  list,
  meId,
  tz,
  conv,
  onRetry,
  onActions,
  onReactions,
  onReply,
  onLoadOlder,
  loadingOlder,
  reserve,
  onAway,
}: {
  list: ChatMessage[];
  meId?: number;
  tz?: string;
  conv?: Conversation;
  onRetry: (m: ChatMessage) => void;
  /** Long press: react, reply, or delete. */
  onActions: (m: ChatMessage) => void;
  /** Tap on a message's reactions: who reacted. */
  onReactions: (m: ChatMessage) => void;
  /** Swipe right: reply. Undefined while replying isn't possible. */
  onReply?: (m: ChatMessage) => void;
  onLoadOlder: () => void;
  loadingOlder: boolean;
  /** Room kept under the newest message for Verse, so it never sits over one. */
  reserve: number;
  /** Whether the list is scrolled up away from the newest messages. */
  onAway: (away: boolean) => void;
}) {
  const away = useRef(false);
  // Newest first, for an inverted list that starts at the bottom and keeps its place.
  const seenUpTo = conv?.seen_up_to;
  const listRef = useRef<FlatList<Row>>(null);
  const rows = useMemo(() => {
    const out: Row[] = [];
    const today = todayIn(tz);
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      const newer = list[i + 1];
      const older = list[i - 1];
      const day = todayIn(tz, new Date(m.created_at));
      const sameAsOlder = older && older.sender.id === m.sender.id && todayIn(tz, new Date(older.created_at)) === day;
      const sameAsNewer = newer && newer.sender.id === m.sender.id && todayIn(tz, new Date(newer.created_at)) === day;
      out.push({ type: "message", m, first: !sameAsOlder, last: !sameAsNewer });
      if (!older || todayIn(tz, new Date(older.created_at)) !== day) {
        out.push({ type: "day", key: `day-${day}`, label: day === today ? "Today" : formatDay(day, { month: "short" }) });
      }
    }
    return out;
  }, [list, tz]);

  if (!list.length) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 32 }}>
        <T variant="headline" style={{ textAlign: "center" }}>
          No messages yet
        </T>
        <T variant="callout" tone="ink3" style={{ textAlign: "center", marginTop: 6 }}>
          {conv?.kind === "section" ? "Say hello to your classmates." : "Start the conversation."}
        </T>
      </View>
    );
  }

  return (
    <FlatList
      ref={listRef}
      inverted
      onScrollToIndexFailed={() => {}}
      data={rows}
      keyExtractor={(r) => (r.type === "day" ? r.key : r.m.client_id || String(r.m.id))}
      // Inverted: the top padding is the room at the bottom, under the newest message.
      contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12, paddingTop: 12 + reserve }}
      onScroll={(e) => {
        const now = e.nativeEvent.contentOffset.y > 24;
        if (now !== away.current) {
          away.current = now;
          onAway(now);
        }
      }}
      scrollEventThrottle={64}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      onEndReached={onLoadOlder}
      onEndReachedThreshold={0.4}
      ListFooterComponent={loadingOlder ? <ActivityIndicator style={{ margin: 12 }} /> : undefined}
      renderItem={({ item }) =>
        item.type === "day" ? (
          <DayLabel label={item.label} />
        ) : (
          <Bubble
            m={item.m}
            mine={item.m.sender.id === meId}
            seen={seenUpTo != null && item.m.id > 0 && item.m.id <= seenUpTo}
            ticks={conv?.kind === "direct"}
            first={item.first}
            last={item.last}
            tz={tz}
            canModerate={!!conv?.is_moderator}
            canReact={(conv?.request_status ?? "accepted") === "accepted" && !conv?.blocked_by_me}
            meId={meId}
            onRetry={onRetry}
            onActions={onActions}
            onReactions={onReactions}
            onReply={(conv?.request_status ?? "accepted") === "accepted" ? onReply : undefined}
            onJump={(id) => {
              const index = rows.findIndex((r) => r.type === "message" && r.m.id === id);
              if (index >= 0) listRef.current?.scrollToIndex({ index, viewPosition: 0.5 });
            }}
          />
        )
      }
    />
  );
}

function DayLabel({ label }: { label: string }) {
  const p = useTheme();
  return (
    <View style={{ alignItems: "center", marginVertical: 12 }}>
      <View style={{ backgroundColor: p.fill, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 4 }}>
        <T variant="caption" tone="ink2">
          {label}
        </T>
      </View>
    </View>
  );
}

/** How far a message is dragged before letting go replies to it. */
const REPLY_AT = 56;

function Bubble({
  m,
  mine,
  seen = false,
  ticks,
  first,
  last,
  tz,
  canModerate,
  canReact: reactable,
  meId,
  onRetry,
  onActions,
  onReactions,
  onReply,
  onJump,
}: {
  m: ChatMessage;
  mine: boolean;
  /** The other person has read this (one-to-one chats where both share "Seen"). */
  seen?: boolean;
  /** One-to-one chats show sent and read ticks on my messages. */
  ticks: boolean;
  first: boolean;
  last: boolean;
  tz?: string;
  canModerate: boolean;
  /** A message request opens to reactions once it's accepted. */
  canReact: boolean;
  meId?: number;
  onRetry: (m: ChatMessage) => void;
  onActions: (m: ChatMessage) => void;
  onReactions: (m: ChatMessage) => void;
  onReply?: (m: ChatMessage) => void;
  onJump: (id: number) => void;
}) {
  const p = useTheme();
  const time = formatTime(m.created_at, tz);
  const canDelete = !m.deleted && m.id > 0 && (mine || canModerate);
  const canReact = reactable && !m.deleted && m.id > 0;
  const canReply = !!onReply && !m.deleted && m.id > 0;
  const hint = canReact || canReply ? "Long press for reactions and more. Swipe right to reply." : canDelete ? "Long press to delete" : undefined;
  const onAccent = mine && !m.deleted && !m.failed;
  const group = !ticks; // a subject chat: names and avatars on other people's messages

  function longPress() {
    if (!canDelete && !canReact && !canReply) return;
    if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    onActions(m);
  }

  // Swipe right to reply, as in WhatsApp: the bubble follows the finger a little way, a reply
  // arrow fades in behind it, and letting go past the mark starts a reply.
  const dx = useSharedValue(0);
  const armed = useSharedValue(false);
  const buzz = () => {
    if (Platform.OS !== "web") Haptics.selectionAsync().catch(() => {});
  };
  const reply = () => onReply?.(m);
  const swipe = Gesture.Pan()
    .enabled(canReply)
    .activeOffsetX(14)
    .failOffsetY([-12, 12])
    .onUpdate((e) => {
      dx.value = Math.max(0, Math.min(e.translationX * 0.7, REPLY_AT + 24));
      const past = dx.value >= REPLY_AT;
      if (past !== armed.value) {
        armed.value = past;
        if (past) runOnJS(buzz)();
      }
    })
    .onEnd(() => {
      if (armed.value) runOnJS(reply)();
      armed.value = false;
      dx.value = withSpring(0, { damping: 20, stiffness: 260 });
    });
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: dx.value }] }));
  const arrow = useAnimatedStyle(() => ({
    opacity: interpolate(dx.value, [12, REPLY_AT], [0, 1], "clamp"),
    transform: [{ scale: interpolate(dx.value, [12, REPLY_AT], [0.6, 1], "clamp") }],
  }));

  // WhatsApp's tail: the first bubble of a run has a sharp corner on the sender's side.
  const shape = mine
    ? { borderRadius: 18, borderTopRightRadius: first ? 4 : 18 }
    : { borderRadius: 18, borderTopLeftRadius: first ? 4 : 18 };

  const meta = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3, marginLeft: "auto", paddingLeft: 10, paddingTop: 2 }}>
      <T variant="caption" style={{ fontSize: 11, fontWeight: "400", fontVariant: ["tabular-nums"], color: onAccent ? p.onAccent : p.ink3, opacity: onAccent ? 0.8 : 1 }}>
        {m.failed ? "Not sent" : time}
      </T>
      {mine && m.pending ? <Icon name="clock" size={12} color={onAccent ? p.onAccent : p.ink3} /> : null}
      {mine && ticks && !m.pending && !m.failed && !m.deleted ? (
        seen ? (
          <Icon name="checks" size={15} weight="bold" color={onAccent ? p.onAccent : p.accentInk} />
        ) : (
          <View style={{ opacity: 0.7 }}>
            <Icon name="check" size={13} color={onAccent ? p.onAccent : p.ink3} />
          </View>
        )
      ) : null}
    </View>
  );

  const label = `${mine ? "You" : m.sender.name}${m.sender.is_teacher ? ", teacher" : ""}, ${time}: ${m.deleted ? "message deleted" : m.body}${
    m.attachments?.length ? `, ${m.attachments.length} file${m.attachments.length > 1 ? "s" : ""}` : ""
  }${m.reply_to ? `, replying to ${m.reply_to.sender_name}` : ""}${m.pending ? ", sending" : m.failed ? ", not sent" : mine && ticks ? (seen ? ", seen" : ", sent") : ""}`;

  const bubble = (
    <Pressable
      accessibilityLabel={label}
      accessibilityHint={m.failed ? "Tap to send again" : hint}
      accessibilityActions={canReply ? [{ name: "activate", label: "Reply" }] : undefined}
      onLongPress={longPress}
      onPress={m.failed ? () => onRetry(m) : undefined}
      style={[
        {
          paddingHorizontal: 10,
          paddingTop: 7,
          paddingBottom: 6,
          gap: 5,
          minWidth: 76,
          opacity: m.pending ? 0.8 : 1,
          backgroundColor: m.deleted ? p.fill : m.failed ? p.dangerSoft : mine ? p.accent : p.surface,
        },
        !mine && !m.deleted && { borderWidth: StyleSheet.hairlineWidth * 2, borderColor: p.line },
        shape,
      ]}
    >
      {!mine && group && first ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <T variant="caption" tone="accentInk" style={{ fontFamily: font.bold }} numberOfLines={1}>
            {m.sender.name}
          </T>
          {m.sender.is_teacher ? (
            <View style={{ backgroundColor: p.accentSoft, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 }}>
              <T variant="caption" tone="accentInk" style={{ fontSize: 11, fontFamily: font.bold }}>
                Teacher
              </T>
            </View>
          ) : null}
        </View>
      ) : null}
      {m.reply_to && !m.deleted ? <Quote quote={m.reply_to} mine={onAccent} meId={meId} onJump={onJump} /> : null}
      {!m.deleted ? m.attachments?.map((f) => <Attachment key={f.id} f={f} mine={onAccent} />) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-end" }}>
        {m.deleted ? (
          <T variant="body" tone="ink3" style={{ fontStyle: "italic", flexShrink: 1 }}>
            Message deleted
          </T>
        ) : m.body ? (
          <T variant="body" tone={onAccent ? "onAccent" : "ink"} selectable style={{ flexShrink: 1 }}>
            {m.body}
          </T>
        ) : null}
        {meta}
      </View>
    </Pressable>
  );

  const chips = m.deleted ? null : <Reactions list={m.reactions ?? []} meId={meId} mine={mine} onOpen={() => onReactions(m)} />;

  return (
    <View style={{ marginTop: first ? 10 : 2 }}>
      {canReply ? (
        <Animated.View style={[{ position: "absolute", left: 4, top: 0, bottom: 0, justifyContent: "center" }, arrow]}>
          <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: p.fill, alignItems: "center", justifyContent: "center" }}>
            <Icon name="reply" size={16} color={p.ink2} />
          </View>
        </Animated.View>
      ) : null}
      <GestureDetector gesture={swipe}>
        <Animated.View
          entering={mine && m.pending ? FadeInDown.springify().damping(20) : undefined}
          style={[mine ? { alignItems: "flex-end" } : { flexDirection: "row", gap: 6, alignItems: "flex-end" }, slide]}
        >
          {!mine && group ? (
            <View style={{ width: 30 }}>{last ? <Avatar text={m.sender.initials} color={m.sender.is_teacher ? "lime" : "slate"} size={30} /> : null}</View>
          ) : null}
          <View style={{ maxWidth: "80%", alignItems: mine ? "flex-end" : "flex-start" }}>
            {bubble}
            {chips}
          </View>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

/** The message a reply answers: a bar, who wrote it, the start of what they said. Tap to jump. */
function Quote({ quote, mine, meId, onJump }: { quote: ReplyQuote; mine: boolean; meId?: number; onJump?: (id: number) => void }) {
  const p = useTheme();
  const who = quote.sender_id === meId ? "You" : quote.sender_name;
  const text = quote.deleted ? "Message deleted" : quote.body || (quote.has_files ? "File" : "");
  return (
    <Pressable
      accessibilityRole={onJump ? "button" : undefined}
      accessibilityLabel={`Replying to ${who}: ${text}`}
      disabled={!onJump || quote.deleted}
      onPress={() => onJump?.(quote.id)}
      style={{
        flexShrink: 1,
        flexGrow: onJump ? 0 : 1,
        borderLeftWidth: 3,
        borderLeftColor: mine ? p.onAccent : p.accent,
        backgroundColor: mine ? "rgba(0,0,0,0.12)" : p.fill,
        borderRadius: 8,
        paddingHorizontal: 9,
        paddingVertical: 5,
      }}
    >
      <T variant="caption" numberOfLines={1} style={{ fontFamily: font.bold, color: mine ? p.onAccent : p.accentInk }}>
        {who}
      </T>
      <T variant="callout" numberOfLines={2} style={{ color: mine ? p.onAccent : p.ink2, opacity: mine ? 0.85 : 1, fontStyle: quote.deleted ? "italic" : "normal" }}>
        {text}
      </T>
    </Pressable>
  );
}

/** A message's reactions as one small pill under it, as in WhatsApp. Tapping it shows who
 *  reacted (and lets you remove yours there); it never removes anything by itself. */
function Reactions({ list, meId, mine, onOpen }: { list: Reaction[]; meId?: number; mine: boolean; onOpen: () => void }) {
  const p = useTheme();
  if (!list.length) return null;
  const total = list.reduce((n, r) => n + r.count, 0);
  const own = meId !== undefined && list.some((r) => r.user_ids.includes(meId));
  return (
    <Animated.View entering={ZoomIn.springify().damping(14).stiffness(260)} style={{ marginTop: -6, paddingHorizontal: 8, alignSelf: mine ? "flex-end" : "flex-start" }}>
      <Press
        accessibilityRole="button"
        accessibilityLabel={`Reactions: ${list.map((r) => `${r.emoji} ${r.count}`).join(", ")}`}
        accessibilityHint="Shows who reacted"
        scaleTo={0.9}
        hitSlop={6}
        onPress={() => {
          if (Platform.OS !== "web") Haptics.selectionAsync().catch(() => {});
          onOpen();
        }}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 2,
          height: 24,
          paddingHorizontal: 7,
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth * 2,
          borderColor: own ? p.accent : p.line,
          backgroundColor: p.surface,
        }}
      >
        {list.map((r) => (
          <Text key={r.emoji} style={{ fontSize: 13 }}>
            {r.emoji}
          </Text>
        ))}
        {total > 1 ? (
          <T variant="caption" tone="ink2" style={{ fontVariant: ["tabular-nums"], marginLeft: 2 }}>
            {total}
          </T>
        ) : null}
      </Press>
    </Animated.View>
  );
}

/** Who reacted to a message, WhatsApp's way: yours says "Tap to remove". */
function ReactionDetails({
  m,
  meId,
  canChange,
  onClose,
  onRemove,
}: {
  m: ChatMessage | null;
  meId?: number;
  canChange: boolean;
  onClose: () => void;
  onRemove: (m: ChatMessage, emoji: string) => void;
}) {
  const p = useTheme();
  const rows = (m?.reactions ?? []).flatMap((r) => r.user_ids.map((uid, i) => ({ emoji: r.emoji, uid, name: r.names[i] ?? "" })));
  // Yours first, as in WhatsApp.
  rows.sort((a, b) => Number(b.uid === meId) - Number(a.uid === meId));
  return (
    <Sheet visible={m !== null} onClose={onClose} title={`${rows.length} reaction${rows.length === 1 ? "" : "s"}`}>
      <View>
        {rows.map((r) => {
          const own = r.uid === meId;
          const content = (
            <>
              <Avatar text={own ? "You".slice(0, 1) : r.name.slice(0, 1).toUpperCase()} color={own ? "lagoon" : "slate"} size={36} />
              <View style={{ flex: 1 }}>
                <T variant="bodyStrong">{own ? "You" : r.name}</T>
                {own && canChange ? (
                  <T variant="caption" tone="ink3" style={{ fontWeight: "400" }}>
                    Tap to remove
                  </T>
                ) : null}
              </View>
              <Text style={{ fontSize: 24 }}>{r.emoji}</Text>
            </>
          );
          const row = { flexDirection: "row" as const, alignItems: "center" as const, gap: 12, paddingVertical: 8 };
          return own && canChange && m ? (
            <Press
              key={`${r.emoji}-${r.uid}`}
              accessibilityRole="button"
              accessibilityLabel={`Your reaction ${r.emoji}. Tap to remove`}
              onPress={() => {
                onRemove(m, r.emoji); // the same emoji again takes yours off
                onClose();
              }}
              style={[row, { borderRadius: 12, marginHorizontal: -8, paddingHorizontal: 8, backgroundColor: p.fill }]}
            >
              {content}
            </Press>
          ) : (
            <View key={`${r.emoji}-${r.uid}`} style={row}>
              {content}
            </View>
          );
        })}
      </View>
    </Sheet>
  );
}

/** Long press on a message: a row of reactions to pick from and, for a message you may remove,
 *  Delete. */
function MessageActions({
  m,
  meId,
  canReact,
  canDelete,
  onClose,
  onReact,
  onReply,
  onDelete,
}: {
  m: ChatMessage | null;
  meId?: number;
  canReact: boolean;
  canDelete: boolean;
  onClose: () => void;
  onReact: (m: ChatMessage, emoji: string) => void;
  onReply?: (m: ChatMessage) => void;
  onDelete: (m: ChatMessage) => Promise<void>;
}) {
  const p = useTheme();
  const mineNow = m?.reactions?.find((r) => meId !== undefined && r.user_ids.includes(meId))?.emoji;

  function remove() {
    if (!m) return;
    const target = m;
    const go = () => onDelete(target).catch((err) => Alert.alert("Couldn't delete", errorDetail(err, "Try again.")));
    onClose();
    if (Platform.OS === "web") {
      if (globalThis.confirm?.("Delete this message for everyone?")) go();
      return;
    }
    // After the sheet has closed: an alert raised while it closes is dropped on iOS.
    setTimeout(() => {
      Alert.alert("Delete this message?", "It's removed for everyone in the chat.", [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: go },
      ]);
    }, 300);
  }

  return (
    <Sheet visible={m !== null} onClose={onClose} title="Message">
      {m && canReact ? (
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          {REACTIONS.map((emoji, i) => (
            <Animated.View key={emoji} entering={ZoomIn.delay(i * 30).springify().damping(13).stiffness(240)}>
              <Press
                accessibilityRole="button"
                accessibilityLabel={`React with ${emoji}`}
                accessibilityState={{ selected: mineNow === emoji }}
                scaleTo={0.85}
                onPress={() => {
                  if (Platform.OS !== "web") Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
                  onReact(m, emoji);
                  onClose();
                }}
                style={{
                  width: 50,
                  height: 50,
                  borderRadius: 25,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: mineNow === emoji ? p.accentSoft : p.fill,
                  borderWidth: mineNow === emoji ? 2 : 0,
                  borderColor: p.accent,
                }}
              >
                <Text style={{ fontSize: 26 }}>{emoji}</Text>
              </Press>
            </Animated.View>
          ))}
        </View>
      ) : null}
      {m && canReact && mineNow ? (
        <T variant="caption" tone="ink3" style={{ textAlign: "center", fontWeight: "400" }}>
          Tap {mineNow} again to take it off.
        </T>
      ) : null}
      {m && onReply ? (
        <Button
          label="Reply"
          icon="reply"
          variant="secondary"
          onPress={() => {
            onReply(m);
            onClose();
          }}
        />
      ) : null}
      {m && m.body.trim() ? (
        <Button
          label="Copy text"
          icon="copy"
          variant="secondary"
          onPress={() => {
            void Clipboard.setStringAsync(m.body);
            if (Platform.OS !== "web") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            onClose();
          }}
        />
      ) : null}
      {m && canDelete ? <Button label="Delete message" icon="trash" variant="danger" onPress={remove} /> : null}
    </Sheet>
  );
}

function Attachment({ f, mine }: { f: StoredFileInfo; mine: boolean }) {
  const p = useTheme();
  const [busy, setBusy] = useState(false);
  const sending = f.id < 0;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${f.name}, ${fileSize(f.size)}`}
      disabled={sending || busy}
      onPress={async () => {
        setBusy(true);
        try {
          await openFile(`/api/chat/files/${f.id}`, f.name, f.content_type);
        } catch {
          Alert.alert("Couldn't open the file", "Check your connection and try again.");
        } finally {
          setBusy(false);
        }
      }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        padding: 10,
        borderRadius: 12,
        backgroundColor: mine ? "rgba(255,255,255,0.16)" : p.fill,
      }}
    >
      {busy ? <ActivityIndicator size="small" color={mine ? p.onAccent : p.ink2} /> : <Icon name="file" size={18} color={mine ? p.onAccent : p.ink2} />}
      <View style={{ flexShrink: 1 }}>
        <T variant="calloutStrong" tone={mine ? "onAccent" : "ink"} numberOfLines={1}>
          {f.name}
        </T>
        <T variant="caption" tone={mine ? "onAccent" : "ink3"} style={{ fontWeight: "400", opacity: mine ? 0.8 : 1 }}>
          {sending ? "Uploading…" : fileSize(f.size)}
        </T>
      </View>
    </Pressable>
  );
}

function Composer({
  placeholder,
  note,
  replyTo,
  meId,
  onCancelReply,
  onSend,
  onTyping,
  onDraft,
}: {
  placeholder: string;
  note: string | null;
  replyTo: ChatMessage | null;
  meId?: number;
  onCancelReply: () => void;
  onSend: (body: string, files: UploadFile[]) => void;
  onTyping: () => void;
  /** What is in the field and whether it has focus, for Verse to read along. */
  onDraft: (draft: { text: string; focused: boolean }) => void;
}) {
  const p = useTheme();
  const insets = useSafeAreaInsets();
  const [text, setText] = useState("");
  const [files, setFiles] = useState<UploadFile[]>([]);
  const [focused, setFocused] = useState(false);
  const input = useRef<React.ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (replyTo) input.current?.focus();
  }, [replyTo]);
  const canSend = text.trim().length > 0 || files.length > 0;
  useEffect(() => onDraft({ text, focused }), [text, focused, onDraft]);

  function send() {
    if (!canSend) return;
    onSend(text.trim(), files);
    setText("");
    setFiles([]);
  }

  async function attach() {
    const picked = await pickFiles(true);
    if (picked) setFiles((list) => [...list, ...picked].slice(0, 5));
  }

  return (
    <View style={[styles.bar, { backgroundColor: p.surface, borderTopColor: p.line, paddingBottom: Math.max(insets.bottom, 10) + 4 }]}>
      {note ? (
        <T variant="caption" tone="ink3" style={{ textAlign: "center", fontWeight: "400", marginBottom: 8 }}>
          {note}
        </T>
      ) : null}
      {replyTo ? (
        <Animated.View entering={FadeInDown.duration(180)} style={{ flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 8 }}>
          <Quote quote={quoteOf(replyTo)} mine={false} meId={meId} />
          <IconButton icon="close" label="Cancel reply" variant="plain" size={36} onPress={onCancelReply} />
        </Animated.View>
      ) : null}
      {files.length ? (
        <Animated.View entering={FadeIn} style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
          {files.map((f, i) => (
            <View key={`${f.uri}-${i}`} style={{ flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: p.fill, borderRadius: radius.pill, paddingLeft: 12, paddingRight: 4, paddingVertical: 4 }}>
              <T variant="caption" tone="ink2" numberOfLines={1} style={{ maxWidth: 160 }}>
                {f.name}
              </T>
              <IconButton icon="close" label={`Remove ${f.name}`} variant="plain" size={28} onPress={() => setFiles((l) => l.filter((_, j) => j !== i))} />
            </View>
          ))}
        </Animated.View>
      ) : null}
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
        <IconButton icon="attach" label="Attach a file" variant="fill" onPress={attach} />
        <TextInput
          ref={input}
          value={text}
          onChangeText={(v) => {
            setText(v);
            if (v) onTyping();
          }}
          placeholder={placeholder}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholderTextColor={p.ink3}
          accessibilityLabel={placeholder}
          multiline
          maxLength={4000}
          style={{
            flex: 1,
            minHeight: 44,
            maxHeight: 130,
            borderRadius: 22,
            borderWidth: 1,
            borderColor: p.line,
            backgroundColor: p.bg,
            paddingHorizontal: 16,
            paddingTop: 11,
            paddingBottom: 11,
            fontFamily: font.regular,
            fontSize: 15,
            color: p.ink,
          }}
        />
        <IconButton icon="send" label="Send" variant={canSend ? "accent" : "fill"} onPress={send} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { paddingTop: 10, paddingHorizontal: 12, borderTopWidth: StyleSheet.hairlineWidth * 2 },
});
