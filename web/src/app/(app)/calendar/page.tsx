"use client";

import { ChipGroup } from "@/components/chip-group";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/icons";
import { addDays, formatDay, formatTime } from "@/lib/format";
import {
  categoryDot,
  categoryLabels,
  categoryTone,
  dayKey,
  useCalendarDaysOff,
  useEventAudiences,
  useEvents,
} from "@/lib/events";
import { AddDaysOff } from "@/components/manage/days-off";
import type { EventCategory } from "@/lib/events";
import { useAssignments, useMe } from "@/lib/queries";
import { PageTitle } from "@/components/page-title";
import { Loading } from "@/components/skeleton";
import { EmptyState } from "@/components/empty-state";
import { ErrorState } from "@/components/error-state";

interface Item {
  key: string;
  /** A day with no classes (not an event). */
  dayOff?: boolean;
  href: string;
  title: string;
  category: EventCategory;
  start: string;
  end: string;
  allDay: boolean;
  cancelled: boolean;
  where: string;
}

const FILTERS: { key: string; label: string; match: (c: EventCategory) => boolean }[] = [
  { key: "all", label: "Everything", match: () => true },
  { key: "exam", label: "Exams", match: (c) => c === "exam" },
  { key: "deadline", label: "Deadlines", match: (c) => c === "deadline" },
  { key: "events", label: "Events", match: (c) => ["seminar", "workshop", "event"].includes(c) },
  { key: "holiday", label: "Holidays", match: (c) => c === "holiday" },
];

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function monthStart(iso: string) {
  return `${iso.slice(0, 7)}-01`;
}

function shiftMonth(iso: string, by: number) {
  const [y, m] = iso.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 10);
}

/** Every day an item touches, so a three-day event shows on all three. */
function daysOf(item: Item, tz?: string) {
  const first = dayKey(item.start, tz);
  const last = dayKey(new Date(new Date(item.end).getTime() - 1), tz);
  const out = [first];
  for (let d = first; d < last && out.length < 62; ) out.push((d = addDays(d, 1)));
  return out;
}

function ItemRow({ item, tz }: { item: Item; tz?: string }) {
  return (
    <li>
      <Link href={item.href} className="press flex items-center gap-3 rounded-row p-3 hover:bg-fill">
        <span className={`w-16 shrink-0 text-footnote font-semibold tabular-nums ${item.cancelled ? "text-ink-3" : ""}`}>
          {item.allDay ? "All day" : formatTime(item.start, tz)}
        </span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-body font-semibold ${item.cancelled ? "text-ink-3 line-through" : ""}`}>
            {item.title}
          </span>
          <span className="block truncate text-footnote text-ink-2">
            {item.cancelled ? "Cancelled" : item.where}
          </span>
        </span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-caption font-semibold ${
          item.dayOff ? "bg-warning/18 text-ink" : categoryTone[item.category]}`}>
          {item.dayOff ? "No classes" : categoryLabels[item.category]}
        </span>
      </Link>
    </li>
  );
}

export default function CalendarPage() {
  const me = useMe().data;
  const tz = me?.institution?.timezone;
  const today = dayKey(new Date(), tz);
  const [view, setView] = useState<"month" | "list">("month");
  const [month, setMonth] = useState(() => monthStart(today));
  const [selected, setSelected] = useState(today);
  const [filter, setFilter] = useState("all");
  const canAdd = (useEventAudiences().data?.length ?? 0) > 0;
  const router = useRouter();
  // New events land on a chosen day from today on: double-click it, or select it and press Add.
  const addOn = (d: string) => `/calendar/new?date=${d >= today ? d : today}`;

  // Month view shows six weeks from the Monday on or before the 1st; list view the next 60 days.
  const first = new Date(`${month}T12:00:00Z`);
  const gridStart = addDays(month, -((first.getUTCDay() + 6) % 7));
  const rangeStart = view === "month" ? gridStart : today;
  const rangeEnd = view === "month" ? addDays(gridStart, 42) : addDays(today, 60);
  const events = useEvents(
    new Date(`${rangeStart}T00:00:00`).toISOString(),
    new Date(`${rangeEnd}T00:00:00`).toISOString(),
  );
  const assignments = useAssignments();
  const daysOff = useCalendarDaysOff(rangeStart, rangeEnd);
  const [markingOff, setMarkingOff] = useState(false);
  const [offMessage, setOffMessage] = useState<string | null>(null);

  const items = useMemo<Item[]>(() => {
    const fromEvents: Item[] = (events.data ?? []).map((e) => ({
      key: `e${e.id}`, href: `/calendar/${e.id}`, title: e.title, category: e.category,
      start: e.starts_at, end: e.ends_at, allDay: e.all_day, cancelled: e.status === "cancelled",
      where: e.mode === "online" ? "Online" : e.location || e.audiences.join(", "),
    }));
    const fromWork: Item[] = (assignments.data ?? [])
      .filter((a) => a.status === "published")
      .map((a) => ({
        key: `a${a.id}`, href: `/assignments/${a.id}`, title: `${a.title} due`, category: "deadline",
        start: a.due_at, end: a.due_at, allDay: false, cancelled: false,
        where: `${a.course_code} · ${a.section_code}`,
      }));
    // Days with no classes: all day, from the first day to the end of the last.
    const fromDaysOff: Item[] = (daysOff.data?.days ?? []).map((d) => ({
      key: `off${d.id}`, href: d.can_remove ? "/manage/days-off" : "/timetable", dayOff: true,
      title: `No classes: ${d.reason}`, category: "holiday",
      start: new Date(`${d.starts_on}T00:00:00`).toISOString(),
      end: new Date(`${addDays(d.ends_on, 1)}T00:00:00`).toISOString(),
      allDay: true, cancelled: false, where: d.applies_to,
    }));
    const match = FILTERS.find((f) => f.key === filter)!.match;
    return [...fromDaysOff, ...fromEvents, ...fromWork]
      .filter((i) => match(i.category))
      .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
  }, [events.data, assignments.data, daysOff.data, filter]);

  const byDay = useMemo(() => {
    const map = new Map<string, Item[]>();
    for (const item of items) {
      for (const d of daysOf(item, tz)) map.set(d, [...(map.get(d) ?? []), item]);
    }
    return map;
  }, [items, tz]);

  const monthLabel = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric", timeZone: "UTC" })
    .format(first);
  const upcomingDays = [...byDay.keys()].filter((d) => d >= today && d < rangeEnd).sort();
  const failed = events.isError || assignments.isError;
  const loading = !failed && (events.isPending || assignments.isPending);
  const retry = () => {
    if (events.isError) events.refetch();
    if (assignments.isError) assignments.refetch();
  };

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-body font-semibold text-ink-2">Exams, events, holidays and deadlines</p>
          <PageTitle className="mt-1 text-large-title font-bold" text="Calendar" />
        </div>
        <div className="flex flex-wrap gap-2">
          {daysOff.data?.can_add && (
            <button onClick={() => { setMarkingOff((m) => !m); setOffMessage(null); }} aria-expanded={markingOff}
              className="press inline-flex h-11 items-center rounded-full bg-fill-strong px-5 text-body font-semibold">
              {markingOff ? "Close" : "Mark day off"}
            </button>
          )}
          {canAdd && (
            <Link href={addOn(selected)}
              className="press inline-flex h-11 items-center rounded-full bg-accent px-5 text-body font-semibold text-on-accent">
              Add event
            </Link>
          )}
        </div>
      </header>

      {offMessage && <p role="status" className="glass rounded-row px-4 py-3 text-footnote text-success-ink">{offMessage}</p>}
      {markingOff && (
        <section aria-label="Mark days with no classes" className="glass rounded-card p-4">
          <p className="mb-2 px-1 text-headline font-semibold">No classes on…</p>
          <AddDaysOff initialDate={selected >= today ? selected : today}
            onDone={(text) => { setMarkingOff(false); if (text) setOffMessage(text); }} />
        </section>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <ChipGroup label="View" value={view} onChange={setView}
          options={[{ value: "month", label: "Month" }, { value: "list", label: "Upcoming" }]} />
        <ChipGroup label="Show" value={filter} onChange={setFilter}
          options={FILTERS.map((f) => ({ value: f.key, label: f.label }))} />
      </div>

      {failed && <ErrorState error={events.error ?? assignments.error} onRetry={retry} what="the calendar" />}

      {view === "month" ? (
        <>
          <section aria-label={monthLabel} className="glass rounded-card p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2 px-1">
              <h2 className="text-title-2 font-bold">{monthLabel}</h2>
              <div className="flex items-center gap-1">
                <button aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}
                  className="press grid size-9 place-items-center rounded-full hover:bg-fill max-sm:size-11">
                  <ChevronLeftIcon className="size-5" />
                </button>
                <button onClick={() => { setMonth(monthStart(today)); setSelected(today); }}
                  className="press h-9 rounded-full px-3 text-footnote font-semibold hover:bg-fill max-sm:h-11">
                  Today
                </button>
                <button aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}
                  className="press grid size-9 place-items-center rounded-full hover:bg-fill max-sm:size-11">
                  <ChevronRightIcon className="size-5" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center">
              {WEEKDAYS.map((w) => (
                <span key={w} aria-hidden="true" className="pb-1 text-caption font-semibold text-ink-2">{w}</span>
              ))}
              {Array.from({ length: 42 }, (_, i) => addDays(gridStart, i)).map((d) => {
                const dayItems = byDay.get(d) ?? [];
                const inMonth = d.slice(0, 7) === month.slice(0, 7);
                const isSel = d === selected;
                return (
                  <button key={d} aria-pressed={isSel}
                    aria-label={`${formatDay(d, { weekday: "long", day: "numeric", month: "long" })}, ${
                      dayItems.length ? `${dayItems.length} ${dayItems.length === 1 ? "item" : "items"}` : "nothing on"}`}
                    onClick={() => setSelected(d)}
                    onDoubleClick={canAdd && d >= today ? () => router.push(addOn(d)) : undefined}
                    title={canAdd && d >= today ? "Double-click to add an event on this day" : undefined}
                    className={`press flex min-h-14 flex-col items-stretch gap-1 rounded-[12px] p-1 text-left sm:min-h-24 sm:p-1.5 ${
                      isSel ? "bg-fill-strong ring-2 ring-accent/60" : "hover:bg-fill"}`}>
                    <span className={`grid size-7 place-items-center self-center rounded-full text-footnote sm:self-start ${
                      d === today ? "bg-accent font-bold text-on-accent" : inMonth ? "font-semibold" : "text-ink-3"}`}>
                      {Number(d.slice(8))}
                    </span>
                    {/* Phones: dots. Wider screens: the first items by name. */}
                    <span className="flex flex-wrap justify-center gap-0.5 sm:hidden" aria-hidden="true">
                      {dayItems.slice(0, 4).map((it) => (
                        <span key={it.key} className={`size-1.5 rounded-full ${it.cancelled ? "bg-ink-3" : categoryDot[it.category]}`} />
                      ))}
                    </span>
                    <span className="hidden flex-col gap-0.5 sm:flex" aria-hidden="true">
                      {dayItems.slice(0, 2).map((it) => (
                        <span key={it.key} className={`truncate rounded-md px-1.5 py-px text-caption font-semibold ${
                          it.cancelled ? "bg-fill text-ink-3 line-through" : categoryTone[it.category]}`}>
                          {it.title}
                        </span>
                      ))}
                      {dayItems.length > 2 && (
                        <span className="px-1.5 text-caption text-ink-2">+{dayItems.length - 2} more</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          <section aria-labelledby="day-h" className="glass rounded-card p-3">
            <h2 id="day-h" className="px-3 pt-2 pb-1 text-headline font-semibold">
              {selected === today ? "Today" : formatDay(selected, { weekday: "long", day: "numeric", month: "long" })}
            </h2>
            {(byDay.get(selected) ?? []).length === 0 ? (
              loading ? (
                <Loading rows={2} />
              ) : failed ? (
                <p className="px-3 pb-3 text-body text-ink-2">We couldn&apos;t load this day.</p>
              ) : (
                <p className="px-3 pb-3 text-body text-ink-2">Nothing on this day.</p>
              )
            ) : (
              <ul className="stagger">{(byDay.get(selected) ?? []).map((it) => <ItemRow key={it.key} item={it} tz={tz} />)}</ul>
            )}
          </section>
        </>
      ) : (
        <>
          {loading && <Loading rows={4} />}
          {!loading && !failed && upcomingDays.length === 0 && (
            <EmptyState title="Nothing in the next two months">
          Exams, events and deadlines for your courses will show up here.
        </EmptyState>
          )}
          {upcomingDays.map((d) => (
            <section key={d} aria-label={d} className="glass rounded-card p-3">
              <h2 className="px-3 pt-2 pb-1 text-headline font-semibold">
                {d === today ? "Today" : formatDay(d, { weekday: "long", day: "numeric", month: "long" })}
              </h2>
              <ul className="stagger">{byDay.get(d)!.map((it) => <ItemRow key={it.key} item={it} tz={tz} />)}</ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}
