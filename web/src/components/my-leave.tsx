"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { DatePicker, todayIso } from "@/components/date-picker";
import { apiFetch, errorDetail } from "@/lib/api";
import { formatDay } from "@/lib/format";

interface Leave {
  id: number;
  starts_on: string;
  ends_on: string;
  reason: string;
}

interface MyLeave {
  can_add: boolean;
  leave: Leave[];
}

export const LEAVE_KEY = ["timetable", "leave"];
const field =
  "h-11 w-full rounded-control border border-transparent bg-[var(--cv-bg)] px-3 text-body outline-none focus:border-accent";
const label = "flex flex-col gap-1.5 text-footnote font-semibold text-ink-2";
const REASONS = ["Sick leave", "Personal leave", "Family emergency", "Official duty"];

function span(l: { starts_on: string; ends_on: string }) {
  const from = formatDay(l.starts_on, { weekday: "short", day: "numeric", month: "short" });
  if (l.starts_on === l.ends_on) return from;
  return `${from} – ${formatDay(l.ends_on, { weekday: "short", day: "numeric", month: "short" })}`;
}

export function useMyLeave() {
  return useQuery({ queryKey: LEAVE_KEY, queryFn: () => apiFetch<MyLeave>("/api/timetable/leave") });
}

/**
 * A teacher's leave: mark a day or a few off, and every class they teach those days is cancelled
 * and its students get an important notice. Removing it brings the classes back.
 */
export function MyLeavePanel({ adding, onAdding }: { adding: boolean; onAdding: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const query = useMyLeave();
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const today = todayIso();
  const leave = query.data?.leave ?? [];

  if (!query.data?.can_add || (!adding && leave.length === 0 && !message)) return null;

  async function remove(l: Leave) {
    try {
      await apiFetch(`/api/timetable/leave/${l.id}`, { method: "DELETE" });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LEAVE_KEY }),
        queryClient.invalidateQueries({ queryKey: ["timetable"] }),
        queryClient.invalidateQueries({ queryKey: ["notices"] }),
      ]);
      setMessage({ ok: true, text: `Your classes are back on ${span(l)}. The notice about your leave was withdrawn.` });
    } catch (err) {
      setMessage({ ok: false, text: errorDetail(err, "Couldn't remove that leave.") });
    }
  }

  return (
    <section aria-labelledby="leave-h" className="glass flex flex-col gap-3 rounded-card p-4">
      <div className="px-1">
        <h2 id="leave-h" className="text-headline font-semibold">Your leave</h2>
        <p className="text-footnote text-ink-2">
          {leave.length > 0
            ? "Your classes on these days are cancelled and your students have been told."
            : "Days you're away: your classes those days are cancelled and your students told."}
        </p>
      </div>
      {message && (
        <p role={message.ok ? "status" : "alert"}
          className={`px-1 text-footnote ${message.ok ? "text-success-ink" : "text-danger-ink"}`}>{message.text}</p>
      )}
      {adding && (
        <AddLeave
          onDone={(text) => {
            onAdding(false);
            if (text) setMessage({ ok: true, text });
          }}
        />
      )}
      {leave.length > 0 && (
        <ul className="flex flex-col">
          {leave.map((l) => (
            <LeaveRow key={l.id} leave={l} past={l.ends_on < today} onRemove={() => remove(l)} />
          ))}
        </ul>
      )}
    </section>
  );
}

function LeaveRow({ leave: l, past, onRemove }: { leave: Leave; past: boolean; onRemove: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <li className={`flex flex-wrap items-center gap-3 rounded-row p-2 ${past ? "opacity-60" : ""}`}>
      <span className="w-1 self-stretch rounded-full bg-danger" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block text-body font-semibold">{span(l)}{past ? " (over)" : ""}</span>
        <span className="block text-footnote text-ink-2">{l.reason || "On leave"}</span>
      </span>
      {past ? null : confirm ? (
        <span className="flex items-center gap-2">
          <span className="text-footnote text-ink-2">Classes back on?</span>
          <button onClick={onRemove} className="press h-8 rounded-full bg-danger px-3 text-footnote font-semibold text-white max-sm:min-h-11">Remove</button>
          <button onClick={() => setConfirm(false)} className="press h-8 rounded-full bg-fill-strong px-3 text-footnote font-semibold max-sm:min-h-11">Keep</button>
        </span>
      ) : (
        <button onClick={() => setConfirm(true)} aria-label={`Remove leave, ${span(l)}`}
          className="press h-8 rounded-full px-3 text-footnote font-semibold text-danger-ink max-sm:min-h-11">Remove</button>
      )}
    </li>
  );
}

function AddLeave({ onDone }: { onDone: (message?: string) => void }) {
  const queryClient = useQueryClient();
  const [from, setFrom] = useState(todayIso());
  const [to, setTo] = useState(todayIso());
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (to < from) return setError("The last day can't be before the first.");
    setBusy(true);
    setError(null);
    try {
      const r = await apiFetch<{ classes: number }>("/api/timetable/leave", {
        method: "POST",
        body: JSON.stringify({ starts_on: from, ends_on: to, reason }),
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: LEAVE_KEY }),
        queryClient.invalidateQueries({ queryKey: ["timetable"] }),
        queryClient.invalidateQueries({ queryKey: ["notices"] }),
      ]);
      const days = span({ starts_on: from, ends_on: to });
      onDone(
        r.classes === 0
          ? `You're on leave ${days}. You have no classes then, so nobody needed telling.`
          : `You're on leave ${days}. ${r.classes} ${r.classes === 1 ? "class is" : "classes are"} cancelled and your students have a notice.`,
      );
    } catch (err) {
      setError(errorDetail(err, "Couldn't mark your leave."));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} noValidate className="arrive flex flex-col gap-3 rounded-row bg-fill p-3" aria-label="Mark leave">
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>
          From
          <DatePicker value={from} label="From" min={todayIso()} className={field}
            onChange={(v) => { setFrom(v); if (to < v) setTo(v); }} />
        </label>
        <label className={label}>
          To (the same day for just one)
          <DatePicker value={to} label="To" min={from} className={field} onChange={setTo} />
        </label>
        <label className={`${label} sm:col-span-2`}>
          Reason (optional, your students see it)
          <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={120}
            className={field} placeholder="Sick leave" />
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
      <p className="px-1 text-footnote text-ink-2">
        Every class you teach on these days will be cancelled, and its students get an important notice.
      </p>
      {error && <p role="alert" className="text-footnote text-danger-ink">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => onDone()} className="press h-10 rounded-full bg-fill-strong px-4 text-footnote font-semibold">Cancel</button>
        <button type="submit" disabled={busy} className="press h-10 rounded-full bg-danger px-4 text-footnote font-semibold text-white disabled:opacity-60">
          {busy ? "Saving…" : "Mark leave and cancel classes"}
        </button>
      </div>
    </form>
  );
}
