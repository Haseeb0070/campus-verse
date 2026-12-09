"use client";

import Link from "next/link";
import { useState } from "react";
import { ChipGroup } from "@/components/chip-group";
import { AddCollege, DeclineRequest } from "@/components/platform/forms";
import { Failed, Loading, PageHead, Said, button } from "@/components/platform/parts";
import { relativeTime } from "@/lib/format";
import { type CollegeRequest, useCollegeRequests } from "@/lib/platform";

type Show = "waiting" | "answered";

/** Campuses that asked to join from the public "Bring CampusVerse to your campus" form. */
export default function RequestsPage() {
  const requests = useCollegeRequests();
  const [show, setShow] = useState<Show>("waiting");
  const [message, setMessage] = useState<string | null>(null);
  const waiting = (requests.data ?? []).filter((r) => r.status === "waiting");
  const answered = (requests.data ?? []).filter((r) => r.status !== "waiting");

  return (
    <>
      <PageHead title="Requests" about="Campuses that asked to join from the public form. Approving one creates the campus and invites its first admin; declining emails them." />
      <Said message={message} onClose={() => setMessage(null)} />
      {requests.isPending && <Loading what="the requests" />}
      {requests.isError && <Failed error={requests.error} fallback="Couldn't load the requests." />}

      {requests.data && (
        <>
          <ChipGroup label="Show" value={show} onChange={setShow} className="self-start"
            options={[{ value: "waiting", label: `Waiting ${waiting.length}` }, { value: "answered", label: `Answered ${answered.length}` }]} />

          {show === "waiting" && (waiting.length === 0 ? (
            <div className="glass rounded-card p-8 text-center">
              <p className="text-headline font-semibold">Nothing is waiting</p>
              <p className="mt-1 text-body text-ink-2">New requests show up here, and you get an email for each one.</p>
            </div>
          ) : (
            <ul className="flex flex-col gap-3">
              {waiting.map((r) => <RequestCard key={r.id} request={r} onMessage={setMessage} />)}
            </ul>
          ))}

          {show === "answered" && (answered.length === 0 ? (
            <p className="glass rounded-card p-8 text-center text-body text-ink-2">No request has been answered yet.</p>
          ) : (
            <ul aria-label="Answered requests" className="glass divide-y divide-divider rounded-card">
              {answered.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-4">
                  <div className="min-w-0">
                    <p className="text-body font-semibold">{r.college_name}</p>
                    <p className="text-footnote text-ink-2">
                      {r.contact_name} · {r.contact_email}
                      {r.decline_reason ? ` · “${r.decline_reason}”` : ""}
                    </p>
                  </div>
                  <p className="text-footnote text-ink-2">
                    <span className={`font-semibold ${r.status === "approved" ? "text-success-ink" : "text-danger-ink"}`}>
                      {r.status === "approved" ? "Approved" : "Declined"}
                    </span>
                    {r.decided_at ? ` ${relativeTime(r.decided_at)}` : ""}
                    {r.decided_by ? ` by ${r.decided_by}` : ""}
                    {r.status === "approved" && r.college_id && (
                      <>
                        {" · "}
                        <Link href={`/platform/colleges/${r.college_id}`} className="font-semibold text-accent-ink hover:underline">Open campus</Link>
                      </>
                    )}
                  </p>
                </li>
              ))}
            </ul>
          ))}
        </>
      )}
    </>
  );
}

function RequestCard({ request: r, onMessage }: { request: CollegeRequest; onMessage: (m: string) => void }) {
  const [panel, setPanel] = useState<null | "approve" | "decline">(null);
  const done = (m?: string) => { setPanel(null); if (m) onMessage(m); };
  const facts = [r.city, r.students ? `about ${r.students} students` : "", r.email_domain ? `@${r.email_domain}` : ""].filter(Boolean);
  return (
    <li className="glass flex flex-col gap-4 rounded-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-headline font-semibold">{r.college_name}</h2>
          <p className="text-footnote text-ink-2">{facts.join(" · ") || "No details given"}</p>
          <p className="mt-2 text-footnote text-ink">
            {r.contact_name}{r.contact_role ? `, ${r.contact_role}` : ""} ·{" "}
            <a href={`mailto:${r.contact_email}`} className="text-accent-ink hover:underline">{r.contact_email}</a>
            {r.contact_phone ? ` · ${r.contact_phone}` : ""}
          </p>
          {r.message && <p className="mt-2 max-w-2xl whitespace-pre-line text-body">{r.message}</p>}
          <p className="mt-2 text-caption text-ink-3">Asked {relativeTime(r.created_at)}</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setPanel((p) => (p === "approve" ? null : "approve"))} aria-expanded={panel === "approve"} className={button.primary}>Approve</button>
          <button onClick={() => setPanel((p) => (p === "decline" ? null : "decline"))} aria-expanded={panel === "decline"} className={`${button.quiet} text-danger-ink`}>Decline</button>
        </div>
      </div>
      {panel === "approve" && <AddCollege request={r} onDone={done} />}
      {panel === "decline" && <DeclineRequest request={r} onDone={done} />}
    </li>
  );
}
