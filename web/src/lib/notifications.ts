"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { PublicationContext } from "centrifuge";
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "./api";
import { getRealtime, useRealtimeConnected } from "./realtime";
import type { AppNotification, NotificationKind } from "./types";
import { playChime, unlockSoundOnFirstTouch } from "./sound";

const key = ["notifications"] as const;

export function useNotifications() {
  const live = useRealtimeConnected();
  return useQuery({
    queryKey: key,
    // Enough to fill the Today / Yesterday / Earlier groups (the server's maximum).
    queryFn: () => apiFetch<{ items: AppNotification[]; unread: number }>("/api/notifications?limit=100"),
    // Live pushes refresh this instantly; polling is only the fallback.
    refetchInterval: live ? 5 * 60_000 : 60_000,
  });
}

export function useMarkRead() {
  const queryClient = useQueryClient();
  return useCallback(
    async (ids?: number[]) => {
      await apiFetch("/api/notifications/read", {
        method: "POST",
        body: JSON.stringify(ids ? { ids } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: key });
    },
    [queryClient],
  );
}

/** What else on screen a notification makes stale. */
const affects: Record<NotificationKind, string[][]> = {
  "notice.published": [["notices"]],
  "class.changed": [["timetable"], ["notices"]],
  "assignment.opened": [["assignments"]],
  "assignment.due_soon": [["assignments"]],
  "grades.released": [["assignments"]],
  "feed.comment": [["feed"]],
  "moderation.action": [["feed"]],
  "resource.shared": [["resources"]],
  "account.correction": [["corrections"]],
  "event.update": [["events"]],
  "class.rep": [["reps"], ["timetable"]],
  "class.reminder": [],
  "message.direct": [["chat", "conversations"]],
  "sync.update": [],
};

/** The kinds a person can filter notifications by, in the order the filter shows them. */
export type NotificationCategory = "classes" | "notices" | "messages" | "requests" | "coursework" | "other";

export const categoryLabels: Record<NotificationCategory, string> = {
  classes: "Classes",
  notices: "Notices",
  messages: "Messages",
  requests: "CR/GR requests",
  coursework: "Coursework",
  other: "Other",
};

const categoryOf: Record<NotificationKind, NotificationCategory> = {
  "class.changed": "classes",
  "class.reminder": "classes",
  "notice.published": "notices",
  "event.update": "notices",
  "message.direct": "messages",
  "feed.comment": "messages",
  "class.rep": "requests",
  "account.correction": "requests",
  "assignment.opened": "coursework",
  "assignment.due_soon": "coursework",
  "grades.released": "coursework",
  "resource.shared": "coursework",
  "moderation.action": "other",
  "sync.update": "other",
};

export function notificationCategory(kind: NotificationKind): NotificationCategory {
  return categoryOf[kind] ?? "other";
}

/** One row on the list: the newest notification, plus older ones from the same source. */
export interface NotificationStack {
  key: string;
  latest: AppNotification;
  /** Older notifications from the same source, newest first. */
  older: AppNotification[];
  unread: number;
}

export interface NotificationDay {
  title: "Today" | "Yesterday" | "Earlier";
  stacks: NotificationStack[];
}

function dayStart(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/**
 * Sorts notifications into Today / Yesterday / Earlier, and folds repeats from one source (the
 * same kind pointing at the same page, like five messages in one chat) into one row.
 */
export function groupNotifications(items: AppNotification[], now = new Date()): NotificationDay[] {
  const today = dayStart(now);
  const yesterday = today - 86_400_000;
  const days: NotificationDay[] = [
    { title: "Today", stacks: [] },
    { title: "Yesterday", stacks: [] },
    { title: "Earlier", stacks: [] },
  ];
  const sorted = [...items].sort((a, b) => b.created_at.localeCompare(a.created_at));
  for (const n of sorted) {
    const at = new Date(n.created_at).getTime();
    const day = at >= today ? days[0] : at >= yesterday ? days[1] : days[2];
    // Without a link there's no shared source to fold by, so the row stands alone.
    const source = n.link ? `${n.kind}|${n.link}` : `${n.kind}|#${n.id}`;
    const stack = day.stacks.find((s) => s.key === source);
    if (stack) {
      stack.older.push(n);
      if (!n.read) stack.unread += 1;
    } else {
      day.stacks.push({ key: source, latest: n, older: [], unread: n.read ? 0 : 1 });
    }
  }
  return days.filter((d) => d.stacks.length > 0);
}

export interface Toast {
  id: number;
  title: string;
  body: string;
  link: string;
}

/** Subscribes to the signed-in user's personal channel; returns toasts to show. */
export function useLiveNotifications(userId: number | undefined) {
  const queryClient = useQueryClient();
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((list) => list.filter((t) => t.id !== id));
  }, []);

  useEffect(() => unlockSoundOnFirstTouch(), []);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    let cleanup = () => {};
    getRealtime().then((centrifuge) => {
      if (!centrifuge || cancelled) return;
      const channel = `user:#${userId}`;
      // A user-limited channel: Centrifugo only lets this user's connection subscribe.
      const sub = centrifuge.getSubscription(channel) ?? centrifuge.newSubscription(channel);
      const onPublication = (ctx: PublicationContext) => {
        if (ctx.info || ctx.data?.type !== "notification.created") return;
        queryClient.invalidateQueries({ queryKey: key });
        for (const k of affects[ctx.data.kind as NotificationKind] ?? []) {
          queryClient.invalidateQueries({ queryKey: k });
        }
        // A chime, a little brighter for important notices (Profile turns it off).
        playChime(String(ctx.data.title ?? "").startsWith("Important"));
        const toast = { id: Date.now() + Math.random(), ...ctx.data } as Toast;
        setToasts((list) => [...list.slice(-2), toast]);
        setTimeout(() => dismiss(toast.id), 6_000);
      };
      sub.on("publication", onPublication);
      sub.subscribe();
      cleanup = () => {
        sub.removeListener("publication", onPublication);
        sub.unsubscribe();
        centrifuge.removeSubscription(sub);
      };
    });
    return () => {
      cancelled = true;
      cleanup();
    };
  }, [userId, queryClient, dismiss]);

  return { toasts, dismiss };
}

export interface NotificationPreference {
  key: string;
  label: string;
  detail: string;
  locked: boolean;
  in_app: boolean;
  email: boolean;
}

export function useNotificationPreferences() {
  return useQuery({
    queryKey: ["notifications", "preferences"],
    queryFn: () => apiFetch<NotificationPreference[]>("/api/notifications/preferences"),
  });
}
