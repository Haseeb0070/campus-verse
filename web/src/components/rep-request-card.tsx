"use client";

import { useState } from "react";
import { errorDetail } from "@/lib/api";
import { formatDay, relativeTime } from "@/lib/format";
import { type RepRequest, repSummary, stageLabel, useRepAnswer } from "@/lib/reps";

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : "");

function when(r: RepRequest) {
  const at = `${formatDay(r.date, { month: "short" })}${r.starts_at ? `, ${hhmm(r.starts_at)}` : ""}`;
  if (r.action === "shift" && r.new_date) {
    return `${at} → ${formatDay(r.new_date, { month: "short" })}${r.new_starts_at ? `, ${hhmm(r.new_starts_at)}` : ""}`;
  }
  return at;
}

/** One request, with the buttons this person may press. */
export function RequestCard({ r, highlight = false }: { r: RepRequest; highlight?: boolean }) {
  const answer = useRepAnswer();
  const [confirmUndo, setConfirmUndo] = useState(false);
  const pending = r.can_decide || r.can_reply;
  const button = "press h-9 rounded-full px-3.5 text-footnote font-semibold disabled:opacity-60 max-sm:min-h-11";
  return (
    <li id={`request-${r.id}`}
      className={`-mx-2 flex scroll-mt-6 flex-col gap-2 rounded-row border-b border-divider px-2 py-4 transition-colors duration-500 last:border-0 ${highlight ? "bg-accent/10" : ""}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-body font-semibold">{repSummary(r)}</span>
        <span className={`rounded-full px-2 py-0.5 text-caption font-semibold ${
          pending ? "bg-warning/20 text-warning-ink" : r.stage === "applied" ? "bg-success/12 text-success-ink" : "bg-fill-strong text-ink-2"
        }`}>
          {r.can_reply ? "Did you know?" : stageLabel[r.stage]}
        </span>
      </div>
      <p className="text-footnote text-ink-2">
        {r.course_code} · {r.section_code} · {when(r)} · asked {relativeTime(r.created_at)}
        {r.note && ` · “${r.note}”`}
        {r.teacher_reply === "known" && " · The teacher knew"}
        {r.decided_by && !pending && ` · ${r.stage === "declined" ? "Declined" : "Approved"} by ${r.decided_by}`}
      </p>
      {r.can_decide && (
        <div className="flex flex-wrap gap-2">
          <button disabled={answer.isPending} onClick={() => answer.mutate({ id: r.id, kind: "decide", yes: true, version: r.version })}
            className={`${button} bg-accent text-on-accent`}>Approve</button>
          <button disabled={answer.isPending} onClick={() => answer.mutate({ id: r.id, kind: "decide", yes: false })}
            className={`${button} bg-fill-strong`}>Decline</button>
        </div>
      )}
      {r.can_reply && !confirmUndo && (
        <div className="flex flex-wrap items-center gap-2">
          <button disabled={answer.isPending} onClick={() => answer.mutate({ id: r.id, kind: "reply", yes: true })}
            className={`${button} bg-accent text-on-accent`}>Yes, I knew</button>
          <button disabled={answer.isPending} onClick={() => setConfirmUndo(true)}
            className={`${button} text-danger-ink hover:bg-danger/10`}>No, undo it</button>
          <span className="text-caption text-ink-3">“No” undoes it and stops {r.requester} changing your lectures.</span>
        </div>
      )}
      {r.can_reply && confirmUndo && (
        <div role="group" aria-label="Confirm undo" className="flex flex-wrap items-center gap-2 rounded-row bg-danger/8 px-3 py-2">
          <span className="text-footnote">
            Undo this change? {r.requester} won&apos;t be able to change your lectures until you allow them again.
          </span>
          <span className="flex gap-2">
            <button disabled={answer.isPending} onClick={() => setConfirmUndo(false)}
              className={`${button} bg-fill-strong`}>Keep it</button>
            <button disabled={answer.isPending}
              onClick={() => answer.mutate({ id: r.id, kind: "reply", yes: false }, { onSettled: () => setConfirmUndo(false) })}
              className={`${button} bg-danger text-white`}>
              {answer.isPending ? "Undoing…" : "Undo and stop them"}
            </button>
          </span>
        </div>
      )}
      {answer.isError && <p role="alert" className="text-footnote text-danger-ink">{errorDetail(answer.error, "That didn't work.")}</p>}
    </li>
  );
}
