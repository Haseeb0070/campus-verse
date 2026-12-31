"use client";

import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ChangeClassDialog } from "@/components/change-class-dialog";
import { ChipGroup } from "@/components/chip-group";
import { ClassRow } from "@/components/class-row";
import { TimeSelect } from "@/components/date-picker";
import { PageTitle } from "@/components/page-title";
import { Select } from "@/components/select";
import { ApiError, apiFetch, errorDetail } from "@/lib/api";
import { addDays, courseBg, formatDay, todayIn } from "@/lib/format";
import { useMe } from "@/lib/queries";
import type { Occurrence } from "@/lib/types";
import { type WeeklyClass, type WeeklyTimetable, useWeeklyTimetable } from "@/lib/manage";
import { Loading } from "@/components/skeleton";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const KINDS = [
  { value: "lecture", label: "Lecture" },
  { value: "lab", label: "Lab" },
  { value: "tutorial", label: "Tutorial" },
];
const NEW_ROOM = "__new";
const field =
  "h-11 w-full rounded-control border border-transparent bg-[var(--cv-bg)] px-3 text-body outline-none focus:border-accent";
const label = "flex flex-col gap-1.5 text-footnote font-semibold text-ink-2";
const hhmm = (t: string) => t.slice(0, 5);

type Draft = {
  section_id: string;
  weekday: string;
  starts_at: string;
  ends_at: string;
  mode: "in_person" | "online";
  room: string;
  newRoom: string;
  kind: string;
};

function draftOf(c?: WeeklyClass, weekday = 0): Draft {
  return {
    section_id: c ? String(c.section_id) : "",
    weekday: String(c?.weekday ?? weekday),
    starts_at: c ? hhmm(c.starts_at) : "",
    ends_at: c ? hhmm(c.ends_at) : "",
    mode: c?.mode ?? "in_person",
    room: c?.room ?? "",
    newRoom: "",
    kind: c?.kind ?? "lecture",
  };
}

/**
 * Manage → Timetable: the regular week for the current term, edited by hand. Add a class, change
 * its day, time or room, or take it off the timetable. One-off changes (cancel or move a single
 * day) are made from the class itself; an import file still works for the whole week at once.
 */
// Where a subject sits: department, then semester, then section.
type Place = { department_id?: number | null; department?: string | null; semester?: number | null;
  cohort_id?: number | null; cohort: string | null };
const deptKey = (p: Place) => String(p.department_id ?? "none");
const semKey = (p: Place) => String(p.semester ?? "none");
const secKey = (p: Place) => String(p.cohort_id ?? "none");
const semLabel = (k: string) => (k === "none" ? "No semester" : `Semester ${k}`);

/** Distinct values in first-seen order, sorted by a key. */
function choices<T>(items: T[], key: (t: T) => string, label: (t: T) => string, order?: (a: string, b: string) => number) {
  const seen = new Map<string, string>();
  for (const t of items) if (!seen.has(key(t))) seen.set(key(t), label(t));
  const out = [...seen.entries()].map(([value, text]) => ({ value, label: text }));
  return order ? out.sort((a, b) => order(a.value, b.value)) : out.sort((a, b) => a.label.localeCompare(b.label));
}

export default function TimetablePage() {
  const week = useWeeklyTimetable();
  const [editing, setEditing] = useState<{ id: number | null; weekday: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pick, setPick] = useState<{ dept?: string; sem?: string; sec?: string }>({});
  // The regular week (edit the timetable) or the real dates (cancel or move one day's class).
  const [view, setView] = useState<"week" | "dates">("week");

  const data = week.data;
  const subjects = data?.subjects ?? [];
  // Department, then semester, then section: each list narrows the next.
  const depts = choices(subjects, deptKey, (s) => s.department ?? "No department");
  const dept = depts.some((d) => d.value === pick.dept) ? pick.dept! : depts[0]?.value;
  const inDept = subjects.filter((s) => deptKey(s) === dept);
  const sems = choices(inDept, semKey, (s) => semLabel(semKey(s)),
    (a, b) => (a === "none" ? 1 : b === "none" ? -1 : Number(a) - Number(b)));
  const sem = sems.some((s) => s.value === pick.sem) ? pick.sem! : sems[0]?.value;
  const inSem = inDept.filter((s) => semKey(s) === sem);
  const secs = choices(inSem, secKey, (s) => s.cohort ?? "Other subjects");
  const sec = secs.some((s) => s.value === pick.sec) ? pick.sec! : secs[0]?.value;
  const inPlace = (p: Place) => deptKey(p) === dept && semKey(p) === sem && secKey(p) === sec;
  const shown = (data?.classes ?? []).filter(inPlace);
  // Adding a class offers this section's subjects only.
  const scoped = data ? { ...data, subjects: subjects.filter(inPlace) } : undefined;
  const where = [depts.find((d) => d.value === dept)?.label, sem ? semLabel(sem) : null,
    secs.find((s) => s.value === sec)?.label].filter(Boolean).join(" · ");
  const days = DAYS.map((name, i) => ({ name, i, classes: shown.filter((c) => c.weekday === i) }))
    // Sunday only appears when something is on it.
    .filter((d) => d.i < 6 || d.classes.length > 0);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <PageTitle className="text-title-1 font-bold" text="Timetable" />
          <p className="mt-1 text-footnote text-ink-2">
            {view === "week"
              ? `The regular week${data ? ` for ${data.term}` : ""}. Changes here apply every week.`
              : "Cancel, move or change the room of one day’s class. Its students are told."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ChipGroup label="Show" value={view} onChange={setView}
            options={[{ value: "week", label: "Regular week" }, { value: "dates", label: "By date" }]} />
          {view === "week" && <button onClick={() => { setEditing({ id: null, weekday: 0 }); setMessage(null); }}
            className="press h-10 rounded-full bg-accent px-4 text-footnote font-semibold text-on-accent max-sm:h-11">
            Add a class
          </button>}
        </div>
      </header>

      {subjects.length > 0 && (
        <nav aria-label="Department, semester and section" className="glass flex flex-col gap-3 rounded-card p-4">
          <PickRow label="Department" value={dept} options={depts}
            onChange={(v) => setPick({ dept: v })} />
          <PickRow label="Semester" value={sem} options={sems}
            onChange={(v) => setPick({ dept, sem: v })} />
          <PickRow label="Section" value={sec} options={secs}
            onChange={(v) => setPick({ dept, sem, sec: v })} />
          <p className="text-footnote text-ink-2">
            <span className="font-semibold text-ink">{where}</span> · {shown.length} {shown.length === 1 ? "class" : "classes"} a week
          </p>
        </nav>
      )}

      {message && <p role="status" className="glass rounded-row px-4 py-3 text-footnote text-success-ink">{message}</p>}
      {week.isPending && <Loading kind="cards" rows={4} />}
      {week.isError && <p role="alert" className="glass rounded-card p-6 text-body">{errorDetail(week.error, "Couldn't load the timetable.")}</p>}

      {scoped && editing?.id === null && (
        <ClassEditor data={scoped} weekday={editing.weekday} onDone={(text) => { setEditing(null); if (text) setMessage(text); }} />
      )}

      {data && data.subjects.length === 0 && (
        <p className="glass rounded-card p-6 text-body text-ink-2">
          There are no subjects for you in {data.term} yet. Add them under Sections &amp; subjects first.
        </p>
      )}

      {data && view === "dates" && <ByDate sections={[...new Set(scoped?.subjects.map((x) => x.section_id) ?? [])]} />}

      {data && data.subjects.length > 0 && view === "week" && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {days.map((d) => (
            <section key={d.name} aria-labelledby={`day-${d.i}`} className="glass flex flex-col gap-1 rounded-card p-3">
              <div className="flex items-center justify-between px-2 pt-1 pb-1">
                <h2 id={`day-${d.i}`} className="text-headline font-semibold">
                  {d.name} <span className="text-ink-3">{d.classes.length || ""}</span>
                </h2>
                <button onClick={() => { setEditing({ id: null, weekday: d.i }); setMessage(null); }}
                  className="press h-11 sm:h-8 rounded-full bg-fill-strong px-3 text-footnote font-semibold"
                  aria-label={`Add a class on ${d.name}`}>
                  Add
                </button>
              </div>
              {d.classes.length === 0 && <p className="px-2 pb-2 text-footnote text-ink-3">No classes.</p>}
              <ul className="flex flex-col">
                {d.classes.map((c) =>
                  editing?.id === c.id ? (
                    <li key={c.id}>
                      <ClassEditor data={data} existing={c} onDone={(text) => { setEditing(null); if (text) setMessage(text); }} />
                    </li>
                  ) : (
                    <ClassItem key={c.id} c={c} onEdit={() => { setEditing({ id: c.id, weekday: c.weekday }); setMessage(null); }}
                      onRemoved={(text) => setMessage(text)} />
                  ),
                )}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** The chosen section's real classes for a week, each with the same Change dialog its teacher
 *  has: an admin or coordinator cancels, moves or re-rooms any of them. */
function ByDate({ sections }: { sections: number[] }) {
  const me = useMe();
  const tz = me.data?.institution?.timezone;
  const [later, setLater] = useState<"now" | "next">("now");
  const [managing, setManaging] = useState<Occurrence | null>(null);
  const start = addDays(todayIn(tz), later === "next" ? 7 : 0);
  const results = useQueries({
    queries: sections.map((id) => ({
      queryKey: ["timetable", start, 7, id],
      queryFn: () => apiFetch<Occurrence[]>(`/api/timetable?start=${start}&days=7&section=${id}`),
    })),
  });
  const pending = results.some((q) => q.isPending);
  const failed = results.find((q) => q.isError);
  const all = results.flatMap((q) => q.data ?? []).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const byDay = new Map<string, Occurrence[]>();
  for (const o of all) byDay.set(o.date, [...(byDay.get(o.date) ?? []), o]);

  return (
    <div className="flex flex-col gap-4">
      <ChipGroup label="Week" value={later} onChange={setLater}
        options={[{ value: "now", label: "Next 7 days" }, { value: "next", label: "The week after" }]} />
      {pending && <Loading kind="cards" rows={3} />}
      {failed && <p role="alert" className="glass rounded-card p-6 text-body">{errorDetail(failed.error, "Couldn't load the classes.")}</p>}
      {!pending && !failed && byDay.size === 0 && (
        <p className="glass rounded-card p-6 text-body text-ink-2">No classes for this section in these days.</p>
      )}
      <div className="grid grid-cols-1 items-start gap-4 2xl:grid-cols-2">
        {[...byDay].map(([day, list]) => (
          <section key={day} aria-label={formatDay(day)} className="glass rounded-card p-4">
            <h2 className="mb-1 px-2.5 text-headline font-semibold">{formatDay(day, { month: "short" })}</h2>
            <ul className="flex flex-col gap-1">
              {list.map((occ) => (
                <ClassRow key={`${occ.meeting_id}-${occ.status}`} occ={occ} timeZone={tz} onManage={setManaging}
                  past={new Date(occ.ends_at).getTime() < Date.now()} />
              ))}
            </ul>
          </section>
        ))}
      </div>
      {managing && (
        <ChangeClassDialog key={`${managing.meeting_id}-${managing.date}-${managing.status}`} occ={managing}
          timeZone={tz} onClose={() => setManaging(null)} asRep={null} />
      )}
    </div>
  );
}

function ClassItem({ c, onEdit, onRemoved }: { c: WeeklyClass; onEdit: () => void; onRemoved: (text: string) => void }) {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/manage/timetable/${c.id}`, { method: "DELETE" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["manage", "timetable"] }),
        queryClient.invalidateQueries({ queryKey: ["timetable"] }),
      ]);
      onRemoved(`${c.course_code} on ${DAYS[c.weekday]} at ${hhmm(c.starts_at)} is off the timetable.`);
    } catch (err) {
      setError(errorDetail(err, "Couldn't remove it. Try again."));
      setBusy(false);
    }
  }

  return (
    <li className="flex flex-wrap items-center gap-3 rounded-row p-2">
      <span className={`w-1 self-stretch rounded-full ${courseBg[c.color]}`} aria-hidden="true" />
      <span className="w-24 shrink-0 text-footnote font-semibold tabular-nums">
        {hhmm(c.starts_at)}–{hhmm(c.ends_at)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-body font-semibold">{c.course_title}</span>
        <span className="block truncate text-footnote text-ink-2">
          {c.course_code} · {c.section_code} · {c.mode === "online" ? "Online" : c.room ?? "No room"}
          {c.kind !== "lecture" ? ` · ${c.kind}` : ""}
        </span>
      </span>
      {confirm ? (
        <span className="flex items-center gap-2">
          <span className="text-footnote text-ink-2">Remove from every week?</span>
          <button onClick={remove} disabled={busy}
            className="press h-11 sm:h-8 rounded-full bg-danger px-3 text-footnote font-semibold text-white disabled:opacity-60">
            {busy ? "Removing…" : "Remove"}
          </button>
          <button onClick={() => setConfirm(false)} className="press h-11 sm:h-8 rounded-full bg-fill-strong px-3 text-footnote font-semibold">
            Keep
          </button>
        </span>
      ) : (
        <span className="flex gap-1.5">
          <button onClick={onEdit} className="press h-11 sm:h-8 rounded-full bg-fill-strong px-3 text-footnote font-semibold"
            aria-label={`Edit ${c.course_code} ${DAYS[c.weekday]} ${hhmm(c.starts_at)}`}>
            Edit
          </button>
          <button onClick={() => setConfirm(true)} className="press h-11 sm:h-8 rounded-full px-3 text-footnote font-semibold text-danger-ink"
            aria-label={`Remove ${c.course_code} ${DAYS[c.weekday]} ${hhmm(c.starts_at)}`}>
            Remove
          </button>
        </span>
      )}
      {error && <p role="alert" className="w-full text-footnote text-danger-ink">{error}</p>}
    </li>
  );
}

function ClassEditor({ data, existing, weekday = 0, onDone }: {
  data: WeeklyTimetable; existing?: WeeklyClass; weekday?: number; onDone: (message?: string) => void;
}) {
  const queryClient = useQueryClient();
  const [d, setD] = useState<Draft>(() => draftOf(existing, weekday));
  const [error, setError] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    setD((x) => ({ ...x, [key]: value }));
    setConflicts([]);
  };

  async function save(force = false) {
    const room = d.room === NEW_ROOM ? d.newRoom.trim() : d.room;
    if (!d.section_id) return setError("Choose the subject.");
    if (!d.starts_at || !d.ends_at) return setError("Choose when it starts and ends.");
    if (d.ends_at <= d.starts_at) return setError("The class has to end after it starts.");
    if (d.mode === "in_person" && !room) return setError("Choose the room, or make it online.");
    setBusy(true);
    setError(null);
    try {
      await apiFetch(existing ? `/api/manage/timetable/${existing.id}` : "/api/manage/timetable", {
        method: existing ? "PUT" : "POST",
        body: JSON.stringify({
          section_id: Number(d.section_id), weekday: Number(d.weekday), starts_at: d.starts_at,
          ends_at: d.ends_at, mode: d.mode, room: d.mode === "online" ? "" : room, kind: d.kind, force,
        }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["manage", "timetable"] }),
        queryClient.invalidateQueries({ queryKey: ["timetable"] }),
      ]);
      const subject = data.subjects.find((s) => s.section_id === Number(d.section_id));
      onDone(`${subject?.course_code ?? "The class"} is ${existing ? "updated" : "added"}: ${DAYS[Number(d.weekday)]} ${d.starts_at}–${d.ends_at}, every week.`);
    } catch (err) {
      const body = err instanceof ApiError ? (err.body as { conflicts?: string[] } | null) : null;
      if (err instanceof ApiError && err.status === 409 && body?.conflicts) setConflicts(body.conflicts);
      else setError(errorDetail(err, "Couldn't save. Try again."));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => { e.preventDefault(); save(); }} noValidate
      className="arrive my-1 flex flex-col gap-3 rounded-row bg-fill p-3" aria-label={existing ? "Edit class" : "Add a class"}>
      <p className="text-headline font-semibold">{existing ? `Edit ${existing.course_code}` : "Add a class"}</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={`${label} sm:col-span-2`}>
          Subject
          <Select value={d.section_id} onChange={(v) => set("section_id", v)} label="Subject" className={field}
            options={data.subjects.map((s) => ({
              value: String(s.section_id), label: `${s.course_code} · ${s.section_code}`,
              detail: [s.course_title, s.cohort].filter(Boolean).join(" · "),
            }))} />
        </label>
        <label className={label}>
          Day
          <Select value={d.weekday} onChange={(v) => set("weekday", v)} label="Day" className={field}
            options={DAYS.map((name, i) => ({ value: String(i), label: name }))} />
        </label>
        <label className={label}>
          Kind
          <Select value={d.kind} onChange={(v) => set("kind", v)} label="Kind" className={field} options={KINDS} />
        </label>
        <label className={label}>
          Starts
          <TimeSelect value={d.starts_at} onChange={(v) => set("starts_at", v)} label="Starts" className={field} />
        </label>
        <label className={label}>
          Ends
          <TimeSelect value={d.ends_at} onChange={(v) => set("ends_at", v)} label="Ends" className={field} />
        </label>
        <div className={label}>
          Where
          <ChipGroup<"in_person" | "online"> label="Where" value={d.mode} onChange={(v) => set("mode", v)}
            className="self-start"
            options={[{ value: "in_person", label: "In a room" }, { value: "online", label: "Online" }]} />
        </div>
        {d.mode === "in_person" && (
          <label className={label}>
            Room
            <Select value={d.room} onChange={(v) => set("room", v)} label="Room" className={field}
              options={[...data.rooms.map((r) => ({ value: r, label: r })), { value: NEW_ROOM, label: "Another room…", detail: "Type its name" }]} />
          </label>
        )}
        {d.mode === "in_person" && d.room === NEW_ROOM && (
          <label className={label}>
            New room
            <input value={d.newRoom} onChange={(e) => set("newRoom", e.target.value)} className={field}
              placeholder="R-127" autoFocus maxLength={32} />
          </label>
        )}
      </div>
      {conflicts.length > 0 && (
        <div role="alert" className="rounded-row bg-warning/18 px-3 py-2.5 text-footnote">
          <p className="font-semibold">This clashes with another class:</p>
          <ul className="mt-1 list-disc pl-5">
            {conflicts.map((c) => <li key={c}>{c}</li>)}
          </ul>
          <p className="mt-1 text-ink-2">Change the time or room, or save it anyway.</p>
        </div>
      )}
      {error && <p role="alert" className="text-footnote text-danger-ink">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => onDone()} className="press h-10 rounded-full bg-fill-strong px-4 text-footnote font-semibold max-sm:h-11">
          Cancel
        </button>
        {conflicts.length > 0 ? (
          <button type="button" onClick={() => save(true)} disabled={busy}
            className="press h-10 rounded-full bg-warning px-4 text-footnote font-semibold text-ink disabled:opacity-60 max-sm:h-11">
            {busy ? "Saving…" : "Save anyway"}
          </button>
        ) : (
          <button type="submit" disabled={busy}
            className="press h-10 rounded-full bg-accent px-4 text-footnote font-semibold text-on-accent disabled:opacity-60 max-sm:h-11">
            {busy ? "Saving…" : existing ? "Save changes" : "Add class"}
          </button>
        )}
      </div>
    </form>
  );
}

/** One row of the department / semester / section picker. */
function PickRow({ label, value, options, onChange }: {
  label: string; value?: string; options: { value: string; label: string }[]; onChange: (v: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3">
      <span className="w-24 shrink-0 text-caption font-semibold uppercase tracking-wide text-ink-3">{label}</span>
      <span role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
        {options.map((o) => (
          <button key={o.value} type="button" role="radio" aria-checked={o.value === value} onClick={() => onChange(o.value)}
            className={`press h-9 rounded-full px-3.5 text-footnote font-semibold max-sm:h-11 ${
              o.value === value ? "bg-accent text-on-accent" : "bg-fill-strong"}`}>
            {o.label}
          </button>
        ))}
      </span>
    </div>
  );
}
