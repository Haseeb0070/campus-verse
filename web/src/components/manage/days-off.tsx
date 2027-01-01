"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { DatePicker, todayIso } from "@/components/date-picker";
import { Select } from "@/components/select";
import { Switch } from "@/components/switch";
import { ErrorState } from "@/components/error-state";
import { Loading } from "@/components/skeleton";
import { apiFetch, errorDetail } from "@/lib/api";
import { formatDay } from "@/lib/format";

interface DayOff {
  id: number;
  starts_on: string;
  ends_on: string;
  reason: string;
  /** Neither classes nor a department: the whole college. */
  classes: string[];
  cohort_ids: number[];
  department: string | null;
  created_by: string | null;
  can_remove: boolean;
}

interface Options {
  whole_college: boolean;
  departments: { id: number; name: string }[];
  classes: { id: number; label: string; department_id: number | null }[];
}

const KEY = ["manage", "timetable", "days-off"];
const field =
  "h-11 w-full rounded-control border border-transparent bg-[var(--cv-bg)] px-3 text-body outline-none focus:border-accent";
const label = "flex flex-col gap-1.5 text-footnote font-semibold text-ink-2";
const REASONS = ["Mid-term exams", "Final exams", "Public holiday", "College event", "Sports week"];

function span(d: DayOff) {
  const from = formatDay(d.starts_on, { weekday: "short", day: "numeric", month: "short" });
  if (d.starts_on === d.ends_on) return from;
  return `${from} – ${formatDay(d.ends_on, { weekday: "short", day: "numeric", month: "short" })}`;
}

/**
 * Days with no classes (exams, a holiday, an event): one date or several, for the whole college
 * or some classes, with a reason. Those days' classes show as off on everyone's timetable,
 * reminders aren't sent, nobody can move a class into them, and the people affected get a notice.
 */
export function DaysOff() {
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: KEY, queryFn: () => apiFetch<DayOff[]>("/api/manage/timetable/days-off") });
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const today = todayIso();
  const days = list.data ?? [];

  async function remove(d: DayOff) {
    try {
      await apiFetch(`/api/manage/timetable/days-off/${d.id}`, { method: "DELETE" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: KEY }),
        queryClient.invalidateQueries({ queryKey: ["timetable"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar-days-off"] }),
      ]);
      setMessage({ ok: true, text: `Classes are back on ${span(d)}. The notice about it was withdrawn.` });
    } catch (err) {
      setMessage({ ok: false, text: errorDetail(err, "Couldn't remove those days.") });
    }
  }

  return (
    <section aria-labelledby="days-off-h" className="glass flex flex-col gap-3 rounded-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div>
          <h2 id="days-off-h" className="text-headline font-semibold">Days with no classes</h2>
          <p className="text-footnote text-ink-2">Exams, holidays or events: classes those days are off, with your reason.</p>
        </div>
        <button onClick={() => { setAdding((a) => !a); setMessage(null); }} aria-expanded={adding}
          className="press h-9 rounded-full bg-fill-strong px-3.5 text-footnote font-semibold max-sm:min-h-11">
          {adding ? "Close" : "Add days off"}
        </button>
      </div>
      {message && (
        <p role={message.ok ? "status" : "alert"}
          className={`px-1 text-footnote ${message.ok ? "text-success-ink" : "text-danger-ink"}`}>{message.text}</p>
      )}
      {adding && <AddDaysOff onDone={(text) => { setAdding(false); if (text) setMessage({ ok: true, text }); }} />}
      {list.isPending && <Loading rows={2} />}
      {list.isError && <ErrorState compact error={list.error} onRetry={() => list.refetch()} what="the days off" />}
      {list.isSuccess && days.length === 0 && !adding && (
        <p className="px-1 text-footnote text-ink-3">None set. Every class runs as on the timetable.</p>
      )}
      {days.length > 0 && (
        <ul className="flex flex-col">
          {days.map((d) => (
            <DayOffRow key={d.id} day={d} past={d.ends_on < today} onRemove={() => remove(d)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function DayOffRow({ day: d, past, onRemove }: { day: DayOff; past: boolean; onRemove: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <li className={`flex flex-wrap items-center gap-3 rounded-row p-2 ${past ? "opacity-60" : ""}`}>
      <span className="w-1 self-stretch rounded-full bg-warning" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold">{span(d)}{past ? " (over)" : ""}</span>
        <span className="block text-footnote text-ink-2">
          {d.reason} · {d.classes.length ? d.classes.join(", ") : d.department ?? "Whole college"}
        </span>
      </span>
      {!d.can_remove ? (
        <span className="text-caption text-ink-3">Set by an admin</span>
      ) : confirm ? (
        <span className="flex items-center gap-2">
          <span className="text-footnote text-ink-2">Classes back on?</span>
          <button onClick={onRemove} className="press h-8 rounded-full bg-danger px-3 text-footnote font-semibold text-white max-sm:min-h-11">Remove</button>
          <button onClick={() => setConfirm(false)} className="press h-8 rounded-full bg-fill-strong px-3 text-footnote font-semibold max-sm:min-h-11">Keep</button>
        </span>
      ) : (
        <button onClick={() => setConfirm(true)} aria-label={`Remove ${d.reason}, ${span(d)}`}
          className="press h-8 rounded-full px-3 text-footnote font-semibold text-danger-ink max-sm:min-h-11">Remove</button>
      )}
    </li>
  );
}

export function AddDaysOff({ onDone, initialDate }: { onDone: (message?: string) => void; initialDate?: string }) {
  const queryClient = useQueryClient();
  const options = useQuery({
    queryKey: [...KEY, "options"],
    queryFn: () => apiFetch<Options>("/api/manage/timetable/days-off/options"),
  });
  const opts = options.data;
  const [from, setFrom] = useState(initialDate ?? todayIso());
  const [to, setTo] = useState(initialDate ?? todayIso());
  const [reason, setReason] = useState("");
  // "college", a department, or chosen classes. Coordinators start on their department.
  const [scope, setScope] = useState<"college" | "department" | "classes">("college");
  const [departmentId, setDepartmentId] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const effectiveScope = opts && !opts.whole_college && scope === "college" ? "department" : scope;
  const department = departmentId || (opts?.departments.length === 1 ? String(opts.departments[0].id) : "");
  const classChoices = (opts?.classes ?? []).filter(
    (c) => opts?.whole_college || !department || c.department_id === Number(department));
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return setError("Say why there are no classes.");
    if (to < from) return setError("The last day can't be before the first.");
    if (effectiveScope === "classes" && picked.length === 0) return setError("Choose at least one class.");
    if (effectiveScope === "department" && !department) return setError("Choose the department.");
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/manage/timetable/days-off", {
        method: "POST",
        body: JSON.stringify({
          starts_on: from, ends_on: to, reason, notify,
          department_id: effectiveScope === "department" ? Number(department) : null,
          cohort_ids: effectiveScope === "classes" ? picked : [],
        }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: KEY }),
        queryClient.invalidateQueries({ queryKey: ["timetable"] }),
        queryClient.invalidateQueries({ queryKey: ["notices"] }),
        queryClient.invalidateQueries({ queryKey: ["calendar-days-off"] }),
      ]);
      const days = from === to ? formatDay(from, { weekday: "short", day: "numeric", month: "short" }) : "those days";
      onDone(`No classes on ${days}: ${reason.trim()}.${notify ? " Everyone affected has a notice." : ""}`);
    } catch (err) {
      setError(errorDetail(err, "Couldn't save the days off."));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate className="arrive flex flex-col gap-3 rounded-row bg-fill p-3" aria-label="Add days with no classes">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          From
          <DatePicker value={from} label="From" className={field}
            onChange={(v) => { setFrom(v); if (to < v) setTo(v); }} />
        </label>
        <label className={label}>
          To (the same day for just one)
          <DatePicker value={to} label="To" min={from} className={field} onChange={setTo} />
        </label>
        <label className={`${label} sm:col-span-2`}>
          Reason
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={120}
            className={field} placeholder="Mid-term exams" />
          <span className="flex flex-wrap gap-1.5 font-normal">
            {REASONS.map((r) => (
              <button key={r} type="button" onClick={() => setReason(r)}
                className={`press h-7 rounded-full px-2.5 text-caption font-semibold ${reason === r ? "bg-accent text-on-accent" : "bg-fill-strong text-ink-2"}`}>
                {r}
              </button>
            ))}
          </span>
        </label>
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-footnote font-semibold text-ink-2">Which classes</span>
        <span role="radiogroup" aria-label="Which classes" className="flex flex-wrap gap-1.5">
          {([
            ...(opts?.whole_college ? [["college", "Whole college"] as const] : []),
            ["department", opts && !opts.whole_college && opts.departments.length === 1 ? opts.departments[0].name : "A department"] as const,
            ["classes", "Only some classes"] as const,
          ]).map(([value, text]) => (
            <button key={value} type="button" role="radio" aria-checked={effectiveScope === value} onClick={() => setScope(value)}
              className={`press h-9 rounded-full px-3.5 text-footnote font-semibold ${effectiveScope === value ? "bg-accent text-on-accent" : "bg-fill-strong"}`}>
              {text}
            </button>
          ))}
        </span>
        {effectiveScope !== "college" && (opts?.departments.length ?? 0) > 1 && (
          <Select value={department} onChange={(v) => { setDepartmentId(v); setPicked([]); }} label="Department" className={field}
            placeholder="Choose the department"
            options={(opts?.departments ?? []).map((d) => ({ value: String(d.id), label: d.name }))} />
        )}
        {effectiveScope === "classes" && (
          <span className="flex flex-wrap gap-1.5" aria-label="Classes">
            {classChoices.map((c) => {
              const on = picked.includes(c.id);
              return (
                <button key={c.id} type="button" aria-pressed={on}
                  onClick={() => setPicked((p) => (on ? p.filter((x) => x !== c.id) : [...p, c.id]))}
                  className={`press h-8 rounded-full px-3 text-footnote font-semibold ${on ? "bg-accent text-on-accent" : "bg-fill-strong text-ink-2"}`}>
                  {c.label}
                </button>
              );
            })}
            {opts && classChoices.length === 0 && <span className="text-footnote text-ink-3">No classes here yet.</span>}
          </span>
        )}
      </div>
      <div className="flex items-center justify-between gap-3 rounded-row bg-[var(--cv-bg)] px-3 py-2">
        <span className="text-footnote">Send everyone affected an important notice</span>
        <Switch checked={notify} onChange={setNotify} label="Send a notice" />
      </div>
      {error && <p role="alert" className="text-footnote text-danger-ink">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => onDone()} className="press h-10 rounded-full bg-fill-strong px-4 text-footnote font-semibold">Cancel</button>
        <button type="submit" disabled={busy} className="press h-10 rounded-full bg-accent px-4 text-footnote font-semibold text-on-accent disabled:opacity-60">
          {busy ? "Saving…" : "Set no classes"}
        </button>
      </div>
    </form>
  );
}
