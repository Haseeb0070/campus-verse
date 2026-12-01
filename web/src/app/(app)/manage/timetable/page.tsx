"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { ChipGroup } from "@/components/chip-group";
import { TimeSelect } from "@/components/date-picker";
import { DaysOff } from "@/components/manage/days-off";
import { PageTitle } from "@/components/page-title";
import { Select } from "@/components/select";
import { ApiError, apiFetch, errorDetail } from "@/lib/api";
import { courseBg } from "@/lib/format";
import { type WeeklyClass, type WeeklyTimetable, useWeeklyTimetable } from "@/lib/manage";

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
export default function TimetablePage() {
  const week = useWeeklyTimetable();
  const [editing, setEditing] = useState<{ id: number | null; weekday: number } | null>(null);
  const [cohort, setCohort] = useState("all");
  const [message, setMessage] = useState<string | null>(null);

  const data = week.data;
  const cohorts = [...new Set((data?.subjects ?? []).map((s) => s.cohort ?? "Other"))];
  const shown = (data?.classes ?? []).filter((c) => cohort === "all" || (c.cohort ?? "Other") === cohort);
  const days = DAYS.map((name, i) => ({ name, i, classes: shown.filter((c) => c.weekday === i) }))
    // Sunday only appears when something is on it.
    .filter((d) => d.i < 6 || d.classes.length > 0);

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <PageTitle className="text-title-1 font-bold" text="Timetable" />
          <p className="mt-1 text-footnote text-ink-2">
            The regular week{data ? ` for ${data.term}` : ""}. Changes here apply every week; to cancel or move
            a single day, open the class from the timetable instead.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {cohorts.length > 1 && (
            <Select value={cohort} onChange={setCohort} label="Class" className="h-10 min-w-44 rounded-full bg-fill-strong px-4 text-footnote font-semibold"
              options={[{ value: "all", label: "Every class" }, ...cohorts.map((c) => ({ value: c, label: c }))]} />
          )}
          <button onClick={() => { setEditing({ id: null, weekday: 0 }); setMessage(null); }}
            className="press h-10 rounded-full bg-accent px-4 text-footnote font-semibold text-on-accent max-sm:h-11">
            Add a class
          </button>
        </div>
      </header>

      {message && <p role="status" className="glass rounded-row px-4 py-3 text-footnote text-success-ink">{message}</p>}
      <DaysOff />
      {week.isPending && <p className="text-body text-ink-2">Loading…</p>}
      {week.isError && <p role="alert" className="glass rounded-card p-6 text-body">{errorDetail(week.error, "Couldn't load the timetable.")}</p>}

      {data && editing?.id === null && (
        <ClassEditor data={data} weekday={editing.weekday} onDone={(text) => { setEditing(null); if (text) setMessage(text); }} />
      )}

      {data && data.subjects.length === 0 && (
        <p className="glass rounded-card p-6 text-body text-ink-2">
          There are no subjects in {data.term} yet. Add them under Sections &amp; subjects first.
        </p>
      )}

      {data && data.subjects.length > 0 && (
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
