import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import type { PublicationContext, Subscription } from "centrifuge";
import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, appendFile, type UploadFile } from "./api";
import { getRealtime, useRealtimeConnected } from "./realtime";
import type { ChatMessage, ChatPerson, Conversation, Me, MessagePage, Reaction, ReplyQuote } from "./types";

type Pages = InfiniteData<MessagePage, number | undefined>;

export const conversationsKey = ["chat", "conversations"] as const;
const messagesKey = (id: number) => ["chat", "messages", id] as const;

export function useConversations() {
  const live = useRealtimeConnected();
  return useQuery({
    queryKey: conversationsKey,
    queryFn: () => apiFetch<Conversation[]>("/api/chat/conversations"),
    refetchInterval: live ? 60_000 : 20_000,
  });
}

export function useConversation(id: number) {
  const live = useRealtimeConnected();
  return useQuery({
    queryKey: ["chat", "conversation", id],
    queryFn: () => apiFetch<Conversation>(`/api/chat/conversations/${id}`),
    // Keeps "Seen" current when live updates are down.
    refetchInterval: live ? false : 20_000,
  });
}

export function useUnreadTotal() {
  const { data } = useConversations();
  return data?.reduce((sum, c) => sum + (c.muted ? 0 : c.unread), 0) ?? 0;
}

export function usePeople(q: string) {
  return useQuery({
    queryKey: ["chat", "people", q],
    queryFn: () => apiFetch<ChatPerson[]>(`/api/chat/people?q=${encodeURIComponent(q)}`),
    placeholderData: (previous) => previous,
  });
}

function randomId() {
  // RFC 4122 v4, which the API's client_id field expects.
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}

/** Insert or replace a message (matched by id, or by the sender's client_id). */
function upsert(qc: QueryClient, conversationId: number, message: ChatMessage) {
  qc.setQueryData<Pages>(messagesKey(conversationId), (data) => {
    if (!data) return data;
    let found = false;
    const pages = data.pages.map((page) => ({
      ...page,
      messages: page.messages.map((m) => {
        if (m.id === message.id || m.client_id === message.client_id) {
          found = true;
          return message;
        }
        return m;
      }),
    }));
    if (!found && pages.length > 0) {
      pages[0] = { ...pages[0], messages: [...pages[0].messages, message] };
    }
    return { ...data, pages };
  });
}

/** The reactions on offer, in the picker's order (the server accepts only these). */
export const REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"] as const;

function setReactions(qc: QueryClient, conversationId: number, id: number, reactions: Reaction[]) {
  qc.setQueryData<Pages>(messagesKey(conversationId), (data) =>
    data && {
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        messages: page.messages.map((m) => (m.id === id ? { ...m, reactions } : m)),
      })),
    },
  );
}

/** What a message's reactions become when `userId` picks `emoji` (null: takes theirs off).
 *  One per person: picking another moves it, picking the same one again takes it off. */
export function withReaction(
  reactions: Reaction[], userId: number, name: string, emoji: string | null,
): Reaction[] {
  const without = reactions
    .map((r) => {
      const at = r.user_ids.indexOf(userId);
      if (at < 0) return r;
      return {
        ...r,
        count: r.count - 1,
        user_ids: r.user_ids.filter((_, i) => i !== at),
        names: r.names.filter((_, i) => i !== at),
      };
    })
    .filter((r) => r.count > 0);
  if (!emoji) return without;
  const existing = without.find((r) => r.emoji === emoji);
  const next = existing
    ? without.map((r) =>
        r.emoji === emoji ? { ...r, count: r.count + 1, user_ids: [...r.user_ids, userId], names: [...r.names, name] } : r,
      )
    : [...without, { emoji, count: 1, user_ids: [userId], names: [name] }];
  const order = (e: string) => (REACTIONS as readonly string[]).indexOf(e);
  return next.sort((a, b) => order(a.emoji) - order(b.emoji));
}

function markDeleted(qc: QueryClient, conversationId: number, id: number) {
  qc.setQueryData<Pages>(messagesKey(conversationId), (data) =>
    data && {
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        messages: page.messages.map((m) => (m.id === id ? { ...m, deleted: true, body: "" } : m)),
      })),
    },
  );
}

/** How a message shows quoted above a reply to it. */
export function quoteOf(m: ChatMessage): ReplyQuote {
  return {
    id: m.id,
    sender_id: m.sender.id,
    sender_name: m.sender.name,
    body: m.body.length > 160 ? `${m.body.slice(0, 159)}…` : m.body,
    deleted: m.deleted,
    has_files: (m.attachments?.length ?? 0) > 0,
  };
}

/** Block or unblock the other person in a one-to-one chat. */
export async function setBlocked(conversationId: number, blocked: boolean) {
  await apiFetch(`/api/chat/conversations/${conversationId}/block`, { method: "POST", body: JSON.stringify({ blocked }) });
}

/** Delete a one-to-one chat for yourself (the other person keeps theirs). */
export async function deleteChat(conversationId: number) {
  await apiFetch(`/api/chat/conversations/${conversationId}`, { method: "DELETE" });
}

export interface Typist {
  userId: string;
  name: string;
}

/** One conversation: history from the API, live updates from Centrifugo, polling while the live
 *  connection is down, and sends that show at once and can be retried when they fail. */
export function useChat(conversationId: number, me: Me | undefined) {
  const qc = useQueryClient();
  const live = useRealtimeConnected();
  const [typists, setTypists] = useState<Typist[]>([]);
  const [online, setOnline] = useState<number | null>(null);
  const typingSub = useRef<Subscription | null>(null);
  const lastTypingSent = useRef(0);

  const messages = useInfiniteQuery({
    queryKey: messagesKey(conversationId),
    initialPageParam: undefined as number | undefined,
    queryFn: ({ pageParam }) =>
      apiFetch<MessagePage>(
        `/api/chat/conversations/${conversationId}/messages?limit=40${pageParam ? `&before=${pageParam}` : ""}`,
      ),
    getNextPageParam: (last) => (last.has_more ? last.messages[0]?.id : undefined),
    refetchInterval: live ? false : 5_000,
  });

  useEffect(() => {
    let cancelled = false;
    const subs: Subscription[] = [];
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const tokens = () =>
      apiFetch<{ channel: string; token: string; typing_channel: string; typing_token: string }>(
        `/api/chat/conversations/${conversationId}/realtime`,
      );

    getRealtime().then(async (centrifuge) => {
      if (!centrifuge || cancelled) return;
      const first = await tokens().catch(() => null);
      if (!first || cancelled) return;

      const chat =
        centrifuge.getSubscription(first.channel) ??
        centrifuge.newSubscription(first.channel, {
          token: first.token,
          getToken: async () => (await tokens()).token,
        });
      chat.on("publication", (ctx: PublicationContext) => {
        if (ctx.info) return; // only the server publishes chat events
        if (ctx.data?.type === "message.created") upsert(qc, conversationId, ctx.data.message);
        if (ctx.data?.type === "message.deleted") markDeleted(qc, conversationId, ctx.data.id);
        if (ctx.data?.type === "message.reactions") {
          setReactions(qc, conversationId, ctx.data.id, ctx.data.reactions ?? []);
          return; // a reaction doesn't change the conversation list
        }
        if (ctx.data?.type === "message.read") qc.invalidateQueries({ queryKey: ["chat", "conversation", conversationId] });
        qc.invalidateQueries({ queryKey: conversationsKey });
      });
      chat.on("subscribed", (ctx) => {
        if (ctx.wasRecovering && !ctx.recovered) {
          qc.invalidateQueries({ queryKey: messagesKey(conversationId) });
        }
        chat.presenceStats().then((s) => !cancelled && setOnline(s.numUsers)).catch(() => {});
      });
      chat.subscribe();
      subs.push(chat);

      const typing =
        centrifuge.getSubscription(first.typing_channel) ??
        centrifuge.newSubscription(first.typing_channel, {
          token: first.typing_token,
          getToken: async () => (await tokens()).typing_token,
        });
      typing.on("publication", (ctx: PublicationContext) => {
        const userId = ctx.info?.user;
        if (!userId || userId === String(me?.id)) return;
        const name: string = (ctx.info?.connInfo as { name?: string } | undefined)?.name ?? "Someone";
        setTypists((list) => [...list.filter((t) => t.userId !== userId), { userId, name }]);
        clearTimeout(timers.get(userId));
        timers.set(
          userId,
          setTimeout(() => setTypists((list) => list.filter((t) => t.userId !== userId)), 4_000),
        );
      });
      typing.subscribe();
      typingSub.current = typing;
      subs.push(typing);
    });

    const presence = setInterval(() => {
      const chat = subs[0];
      if (chat?.state === "subscribed") {
        chat.presenceStats().then((s) => setOnline(s.numUsers)).catch(() => {});
      }
    }, 20_000);

    return () => {
      cancelled = true;
      clearInterval(presence);
      timers.forEach(clearTimeout);
      typingSub.current = null;
      getRealtime().then((centrifuge) => {
        for (const sub of subs) {
          sub.unsubscribe();
          sub.removeAllListeners();
          centrifuge?.removeSubscription(sub);
        }
      });
    };
  }, [conversationId, qc, me?.id]);

  // Files picked for a message, kept by client id so a failed send can be retried with them.
  const filesFor = useRef(new Map<string, UploadFile[]>());
  // Messages still sending, or that failed. Kept apart from the fetched pages, which a refetch
  // replaces wholesale, so an unsent message never disappears from under the person.
  const [outbox, setOutbox] = useState<ChatMessage[]>([]);
  const putOutbox = useCallback((m: ChatMessage) => {
    setOutbox((list) => [...list.filter((x) => x.client_id !== m.client_id), m]);
  }, []);

  const send = useCallback(
    async (body: string, retryOf?: ChatMessage, files: UploadFile[] = [], replyTo?: ChatMessage | null) => {
      if (!me) return;
      const optimistic: ChatMessage = retryOf
        ? { ...retryOf, pending: true, failed: false }
        : {
            id: -Date.now(),
            conversation_id: conversationId,
            client_id: randomId(),
            body,
            deleted: false,
            created_at: new Date().toISOString(),
            sender: {
              id: me.id,
              name: me.full_name,
              initials: `${(me.preferred_name || me.first_name)[0] ?? ""}${me.last_name[0] ?? ""}`.toUpperCase(),
              is_teacher: false,
            },
            attachments: files.map((f, i) => ({
              id: -(i + 1),
              name: f.name,
              size: f.size ?? 0,
              content_type: f.type,
            })),
            reply_to: replyTo ? quoteOf(replyTo) : null,
            pending: true,
          };
      if (!retryOf && files.length) filesFor.current.set(optimistic.client_id, files);
      const toSend = filesFor.current.get(optimistic.client_id) ?? [];
      putOutbox(optimistic);
      try {
        let saved: ChatMessage;
        if (toSend.length) {
          const form = new FormData();
          form.append("client_id", optimistic.client_id);
          form.append("body", optimistic.body);
          if (optimistic.reply_to) form.append("reply_to", String(optimistic.reply_to.id));
          toSend.forEach((f) => appendFile(form, "files", f));
          saved = await apiFetch<ChatMessage>(`/api/chat/conversations/${conversationId}/attachments`, {
            method: "POST",
            body: form,
          });
        } else {
          saved = await apiFetch<ChatMessage>(`/api/chat/conversations/${conversationId}/messages`, {
            method: "POST",
            body: JSON.stringify({
              body: optimistic.body,
              client_id: optimistic.client_id,
              reply_to: optimistic.reply_to?.id ?? null,
            }),
          });
        }
        filesFor.current.delete(optimistic.client_id);
        upsert(qc, conversationId, saved);
        setOutbox((list) => list.filter((x) => x.client_id !== optimistic.client_id));
        qc.invalidateQueries({ queryKey: conversationsKey });
      } catch {
        putOutbox({ ...optimistic, pending: false, failed: true });
      }
    },
    [conversationId, me, qc, putOutbox],
  );

  const remove = useCallback(
    async (message: ChatMessage) => {
      await apiFetch(`/api/chat/messages/${message.id}`, { method: "DELETE" });
      markDeleted(qc, conversationId, message.id);
    },
    [conversationId, qc],
  );

  /** React to a message (another emoji moves yours; the same one takes it off). Shown at once,
   *  then set to what the server says; put back if it fails. */
  const react = useCallback(
    async (message: ChatMessage, emoji: string) => {
      if (!me || message.id < 0) return;
      const before = message.reactions ?? [];
      const mineNow = before.find((r) => r.user_ids.includes(me.id))?.emoji ?? null;
      const choice = mineNow === emoji ? null : emoji;
      setReactions(qc, conversationId, message.id, withReaction(before, me.id, me.preferred_name || me.first_name || me.full_name, choice));
      try {
        const res = await apiFetch<{ reactions: Reaction[] }>(`/api/chat/messages/${message.id}/reaction`, {
          method: "POST",
          body: JSON.stringify({ emoji: choice }),
        });
        setReactions(qc, conversationId, message.id, res.reactions);
      } catch {
        setReactions(qc, conversationId, message.id, before);
      }
    },
    [conversationId, me, qc],
  );

  const markRead = useCallback(
    async (messageId: number) => {
      await apiFetch(`/api/chat/conversations/${conversationId}/read`, {
        method: "POST",
        body: JSON.stringify({ message_id: messageId }),
      }).catch(() => {});
      qc.invalidateQueries({ queryKey: conversationsKey });
    },
    [conversationId, qc],
  );

  /** Throttled "I'm typing" signal; never stored. */
  const notifyTyping = useCallback(() => {
    const now = Date.now();
    if (now - lastTypingSent.current < 2_000) return;
    lastTypingSent.current = now;
    typingSub.current?.publish({ typing: true }).catch(() => {});
  }, []);

  // Oldest first, then anything still in the outbox that the server doesn't have yet.
  const fetched = messages.data ? [...messages.data.pages].reverse().flatMap((page) => page.messages) : [];
  const known = new Set(fetched.map((m) => m.client_id));
  const list = [...fetched, ...outbox.filter((m) => !known.has(m.client_id))];

  return { messages, list, send, remove, react, markRead, notifyTyping, typists, online, live };
}
