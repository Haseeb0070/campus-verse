"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  AssignmentsIcon,
  BellIcon,
  CalendarIcon,
  ChatIcon,
  ChevronDownIcon,
  FeedIcon,
  FlagIcon,
  NoticesIcon,
  PersonIcon,
  ResourcesIcon,
  TimetableIcon,
} from "@/components/icons";
import { ChipGroup } from "@/components/chip-group";
import { relativeTime } from "@/lib/format";
import {
  categoryLabels,
  groupNotifications,
  type NotificationCategory,
  type NotificationStack,
  notificationCategory,
  useMarkRead,
  useNotifications,
} from "@/lib/notifications";
import { type RepRequest, useRepAnswer, useRepRequestsIf } from "@/lib/reps";
import type { AppNotification, NotificationKind } from "@/lib/types";
import { PageTitle } from "@/components/page-title";

const icons: Partial<Record<NotificationKind, typeof BellIcon>> = {
  "notice.published": NoticesIcon,
  "class.changed": TimetableIcon,
  "assignment.opened": AssignmentsIcon,
  "assignment.due_soon": AssignmentsIcon,
  "grades.released": AssignmentsIcon,
  "feed.comment": FeedIcon,
  "moderation.action": FlagIcon,
  "resource.shared": ResourcesIcon,
  "account.correction": PersonIcon,
  "event.update": CalendarIcon,
  "class.rep": TimetableIcon,
  "class.reminder": TimetableIcon,
  "message.direct": ChatIcon,
};

type Filter = "all" | "unread" | NotificationCategory;

/** A CR/GR notification's request, so its Approve / "Did you know?" buttons sit right on it. */
function RepButtons({ link, requests }: { link: string; requests: RepRequest[] }) {
  const id = Number(/request-(\d+)/.exec(link)?.[1]);
  const r = requests.find((x) => x.id === id);
  const answer = useRepAnswer();
  if (!r || !(r.can_decide || r.can_reply)) return null;
  const button = "press h-11 rounded-full px-4 text-footnote font-semibold disabled:opacity-60 sm:h-9";
  const go = (kind: "decide" | "reply", yes: boolean) => answer.mutate({ id: r.id, kind, yes, version: r.version });
  return (
    <span className="mt-2 flex flex-wrap gap-2">
      {r.can_decide ? (
        <>
          <button disabled={answer.isPending} onClick={() => go("decide", true)} className={`${button} bg-accent text-on-accent`}>Approve</button>
          <button disabled={answer.isPending} onClick={() => go("decide", false)} className={`${button} bg-fill-strong`}>Decline</button>
        </>
      ) : (
        <>
          <button disabled={answer.isPending} onClick={() => go("reply", true)} className={`${button} bg-accent text-on-accent`}>Yes, I knew</button>
          <button disabled={answer.isPending} onClick={() => go("reply", false)} className={`${button} text-danger-ink hover:bg-danger/10`}>No, undo it</button>
        </>
      )}
    </span>
  );
}

/** One notification as a tappable row. */
function Row({ n, onOpen, compact = false }: { n: AppNotification; onOpen: (n: AppNotification) => void; compact?: boolean }) {
  const Icon = icons[n.kind] ?? BellIcon;
  return (
    <button
      onClick={() => onOpen(n)}
      className={`press flex w-full items-start gap-3 rounded-row text-left hover:bg-fill ${compact ? "px-3 py-2" : "p-3"} ${
        n.read ? "" : "bg-accent/5"
      }`}
    >
      {compact ? (
        <span className="w-9 shrink-0" aria-hidden="true" />
      ) : (
        <span
          className={`grid size-9 shrink-0 place-items-center rounded-full ${
            n.read ? "bg-fill-strong text-ink-2" : "bg-accent/15 text-accent-ink"
          }`}
        >
          <Icon className="size-5" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className={`block break-words ${compact ? "text-footnote" : "text-body"} ${n.read ? "text-ink-2" : "font-semibold"}`}>
          {n.title}
        </span>
        {n.body && <span className="block break-words text-footnote text-ink-2">{n.body}</span>}
        <span className="mt-0.5 block text-caption text-ink-3">{relativeTime(n.created_at)}</span>
      </span>
      {!n.read && (
        <span className="mt-2 size-2.5 shrink-0 rounded-full bg-accent">
          <span className="sr-only">Unread</span>
        </span>
      )}
    </button>
  );
}

/** The newest notification from one source, with its older repeats folded underneath. */
function StackRow({
  stack,
  onOpen,
  repRequests,
}: {
  stack: NotificationStack;
  onOpen: (n: AppNotification) => void;
  repRequests: RepRequest[];
}) {
  const [open, setOpen] = useState(false);
  const n = stack.latest;
  const more = stack.older.length;
  return (
    <li className="flex flex-col">
      <Row n={n} onOpen={onOpen} />
      {n.kind === "class.rep" && (
        <span className="pb-2 pl-15">
          <RepButtons link={n.link} requests={repRequests} />
        </span>
      )}
      {more > 0 && (
        <>
          <button
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="press ml-12 inline-flex min-h-11 items-center gap-1.5 self-start rounded-full px-3 text-footnote font-semibold text-accent-ink hover:bg-fill sm:min-h-9"
          >
            {open ? "Hide" : `${more} more like this`}
            {!open && stack.unread - (n.read ? 0 : 1) > 0 && (
              <span className="text-ink-3">· {stack.unread - (n.read ? 0 : 1)} unread</span>
            )}
            <ChevronDownIcon className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} />
          </button>
          {open && (
            <ul className="flex flex-col">
              {stack.older.map((o) => (
                <li key={o.id}>
                  <Row n={o} onOpen={onOpen} compact />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

export default function NotificationsPage() {
  const router = useRouter();
  const notifications = useNotifications();
  const markRead = useMarkRead();
  const items = notifications.data?.items ?? [];
  const unread = notifications.data?.unread ?? 0;
  const hasRep = items.some((n) => n.kind === "class.rep");
  const repRequests = useRepRequestsIf(hasRep);
  const [filter, setFilter] = useState<Filter>("all");

  async function open(n: AppNotification) {
    if (!n.read) markRead([n.id]);
    if (n.link) router.push(n.link);
  }

  // Only the kinds this person actually has get a filter chip.
  const present = new Set(items.map((n) => notificationCategory(n.kind)));
  const categories = (Object.keys(categoryLabels) as NotificationCategory[]).filter((c) => present.has(c));
  const visible = items.filter((n) =>
    filter === "all" ? true : filter === "unread" ? !n.read : notificationCategory(n.kind) === filter,
  );
  const days = groupNotifications(visible);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-body font-semibold text-ink-2">
            {unread ? `${unread} unread` : "You're all caught up"}
          </p>
          <PageTitle className="mt-1 text-large-title font-bold" text="Notifications" />
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/profile#notifications"
            className="press inline-flex h-11 items-center rounded-full px-4 text-footnote font-semibold text-accent-ink hover:bg-fill sm:h-10"
          >
            Settings
          </Link>
          {unread > 0 && (
            <button
              onClick={() => markRead()}
              className="press h-11 rounded-full bg-fill-strong px-4 text-footnote font-semibold sm:h-10"
            >
              Mark all as read
            </button>
          )}
        </div>
      </header>

      {items.length > 0 && (
        <ChipGroup<Filter>
          label="Show"
          value={filter}
          onChange={setFilter}
          className="self-start"
          options={[
            { value: "all", label: "All" },
            { value: "unread", label: unread ? `Unread (${unread})` : "Unread" },
            ...categories.map((c) => ({ value: c as Filter, label: categoryLabels[c] })),
          ]}
        />
      )}

      {notifications.isPending && <p className="text-body text-ink-2">Loading…</p>}
      {notifications.isSuccess && items.length === 0 && (
        <div className="glass rounded-card p-6">
          <p className="text-headline font-semibold">Nothing yet</p>
          <p className="mt-1 text-body text-ink-2">
            New notices, class changes, assignments, deadlines and grades will show up here.
          </p>
        </div>
      )}
      {items.length > 0 && visible.length === 0 && (
        <div className="glass rounded-card p-6">
          <p className="text-headline font-semibold">
            {filter === "unread" ? "No unread notifications" : "Nothing here"}
          </p>
          <button
            onClick={() => setFilter("all")}
            className="press mt-3 h-11 rounded-full bg-fill-strong px-4 text-footnote font-semibold sm:h-10"
          >
            Show all
          </button>
        </div>
      )}

      {days.map((day) => (
        <section key={day.title} aria-label={day.title} className="glass rounded-card p-2 sm:p-3">
          <h2 className="px-3 pt-2 pb-1 text-headline font-semibold">{day.title}</h2>
          <ul className="stagger flex flex-col gap-0.5">
            {day.stacks.map((s) => (
              <StackRow key={s.key} stack={s} onOpen={open} repRequests={repRequests.data ?? []} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
