"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { DatePicker, todayIso } from "@/components/date-picker";
import { Switch } from "@/components/switch";
import { apiFetch, errorDetail } from "@/lib/api";
import { formatDay } from "@/lib/format";

interface DayOff {
  id: number;
  starts_on: string;
  ends_on: string;
  reason: string;
  /** Empty: the whole college. */
  classes: string[];
  cohort_ids: number[];
  created_by: string | null;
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
  const [message, setMessage] = useState<string | null>(null);
  const today = todayIso();
  const days = list.data ?? [];

  async function remove(d: DayOff) {
    try {
      await apiFetch(`/api/manage/timetable/days-off/${d.id}`, { method: "DELETE" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: KEY }),
        queryClient.invalidateQueries({ queryKey: ["timetable"] }),
      ]);
      setMessage(`Classes are back on ${span(d)}. The notice about it was withdrawn.`);
    } catch (err) {
      setMessage(errorDetail(err, "Couldn't remove those days."));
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
          className="press h-9 rounded-full bg-fill-strong px-3.5 text-footnote font-semibold">
          {adding ? "Close" : "Add days off"}
        </button>
      </div>
      {message && <p role="status" className="px-1 text-footnote text-success-ink">{message}</p>}
      {adding && <AddDaysOff onDone={(text) => { setAdding(false); if (text) setMessage(text); }} />}
      {days.length === 0 && !adding && (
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
          {d.reason} · {d.classes.length ? d.classes.join(", ") : "Whole college"}
        </span>
      </span>
      {confirm ? (
        <span className="flex items-center gap-2">
          <span className="text-footnote text-ink-2">Classes back on?</span>
          <button onClick={onRemove} className="press h-8 rounded-full bg-danger px-3 text-footnote font-semibold text-white">Remove</button>
          <button onClick={() => setConfirm(false)} className="press h-8 rounded-full bg-fill-strong px-3 text-footnote font-semibold">Keep</button>
        </span>
      ) : (
        <button onClick={() => setConfirm(true)} aria-label={`Remove ${d.reason}, ${span(d)}`}
          className="press h-8 rounded-full px-3 text-footnote font-semibold text-danger-ink">Remove</button>
      )}
    </li>
  );
}

function AddDaysOff({ onDone }: { onDone: (message?: string) => void }) {
  const queryClient = useQueryClient();
  const classes = useQuery({
    queryKey: [...KEY, "classes"],
    queryFn: () => apiFetch<{ id: number; label: string }[]>("/api/manage/timetable/days-off/classes"),
  });
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const [reason, setReason] = useState("");
  const [whole, setWhole] = useState(true);
  const [picked, setPicked] = useState<number[]>([]);
  const [notify, setNotify] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!reason.trim()) return setError("Say why there are no classes.");
    if (to < from) return setError("The last day can't be before the first.");
    if (!whole && picked.length === 0) return setError("Choose at least one class, or the whole college.");
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/manage/timetable/days-off", {
        method: "POST",
        body: JSON.stringify({ starts_on: from, ends_on: to, reason, cohort_ids: whole ? [] : picked, notify }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: KEY }),
        queryClient.invalidateQueries({ queryKey: ["timetable"] }),
        queryClient.invalidateQueries({ queryKey: ["notices"] }),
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
        <span role="radiogroup" aria-label="Which classes" className="flex gap-1.5">
          {([[true, "Whole college"], [false, "Only some classes"]] as const).map(([value, text]) => (
            <button key={text} type="button" role="radio" aria-checked={whole === value} onClick={() => setWhole(value)}
              className={`press h-9 rounded-full px-3.5 text-footnote font-semibold ${whole === value ? "bg-accent text-on-accent" : "bg-fill-strong"}`}>
              {text}
            </button>
          ))}
        </span>
        {!whole && (
          <span className="flex flex-wrap gap-1.5" aria-label="Classes">
            {(classes.data ?? []).map((c) => {
              const on = picked.includes(c.id);
              return (
                <button key={c.id} type="button" aria-pressed={on}
                  onClick={() => setPicked((p) => (on ? p.filter((x) => x !== c.id) : [...p, c.id]))}
                  className={`press h-8 rounded-full px-3 text-footnote font-semibold ${on ? "bg-accent text-on-accent" : "bg-fill-strong text-ink-2"}`}>
                  {c.label}
                </button>
              );
            })}
            {classes.data?.length === 0 && <span className="text-footnote text-ink-3">No classes set up yet.</span>}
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
