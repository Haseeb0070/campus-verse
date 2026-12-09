"use client";

import Link from "next/link";
import { useState } from "react";
import { StudentLimit } from "@/components/platform/forms";
import { Failed, Loading, PageHead, Said, StatusPill, button, bytes } from "@/components/platform/parts";
import { type College, type CollegeUsage, useAllUsage, usePlatform } from "@/lib/platform";

/** How full each campus's student limit is, shown as a plain bar with the numbers beside it. */
function LimitBar({ students, limit }: { students: number; limit: number | null }) {
  if (!limit) return <p className="text-footnote text-ink-2"><span className="font-semibold text-ink tabular-nums">{students}</span> students · no limit</p>;
  const share = Math.min(100, Math.round((students / limit) * 100));
  const full = students >= limit;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-footnote text-ink-2">
        <span className="font-semibold text-ink tabular-nums">{students} of {limit}</span> students{full ? " · full" : ` · ${limit - students} left`}
      </p>
      <div className="h-1.5 w-full max-w-56 overflow-hidden rounded-full bg-fill-strong" role="img" aria-label={`${share}% of the student limit used`}>
        <div className={`h-full rounded-full ${full ? "bg-danger" : share >= 85 ? "bg-warning" : "bg-accent"}`} style={{ width: `${share}%` }} />
      </div>
    </div>
  );
}

function Row({ college: c, usage, loading, onMessage }: { college: College; usage?: CollegeUsage; loading: boolean; onMessage: (m: string) => void }) {
  const [editing, setEditing] = useState(false);
  const people = usage ? usage.students + usage.teachers + usage.staff : c.people;
  const numbers: [string, string][] = usage
    ? [
        ["Signed in, 7 days", `${usage.signed_in_7_days} of ${people}`],
        ["Messages, 30 days", String(usage.messages_30_days)],
        ["Storage", bytes(usage.storage_bytes)],
      ]
    : [];
  return (
    <li className="flex flex-col gap-3 px-5 py-4">
      <div className="grid grid-cols-1 items-center gap-x-6 gap-y-3 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.6fr)_auto]">
        <div className="min-w-0">
          <Link href={`/platform/colleges/${c.id}`} className="text-headline font-semibold hover:underline">{c.name}</Link>
          <p className="mt-0.5 flex items-center gap-2 text-footnote text-ink-2">
            <StatusPill active={c.active} />
            {c.teachers} teachers
          </p>
        </div>
        <LimitBar students={c.students} limit={c.student_limit} />
        <dl className="grid grid-cols-3 gap-3">
          {loading && <p className="col-span-3 text-footnote text-ink-3">Counting…</p>}
          {!loading && !usage && <p className="col-span-3 text-footnote text-danger-ink">Couldn&apos;t count this campus.</p>}
          {numbers.map(([k, v]) => (
            <div key={k}>
              <dd className="text-body font-semibold tabular-nums">{v}</dd>
              <dt className="text-caption text-ink-2">{k}</dt>
            </div>
          ))}
        </dl>
        <button onClick={() => setEditing((e) => !e)} aria-expanded={editing} className={`${button.quiet} justify-self-start md:justify-self-end`}>
          {c.student_limit ? "Change limit" : "Set a limit"}
        </button>
      </div>
      {editing && (
        <StudentLimit college={c} onCancel={() => setEditing(false)} onDone={(m) => { setEditing(false); if (m) onMessage(m); }} />
      )}
    </li>
  );
}

/** Every campus's student limit and how much it uses CampusVerse, side by side. */
export default function UsagePage() {
  const platform = usePlatform();
  const colleges = platform.data?.colleges ?? [];
  const usage = useAllUsage(colleges.map((c) => c.id));
  const [message, setMessage] = useState<string | null>(null);

  return (
    <>
      <PageHead title="Usage & limits"
        about="How much each campus uses CampusVerse, and the most students it may have. A limit only stops new students: nobody already in is removed." />
      <Said message={message} onClose={() => setMessage(null)} />
      {platform.isPending && <Loading what="the campuses" />}
      {platform.isError && <Failed error={platform.error} fallback="Couldn't load the campuses." />}
      {platform.data && (colleges.length === 0 ? (
        <p className="glass rounded-card p-8 text-center text-body text-ink-2">No campuses yet, so there&apos;s nothing to count.</p>
      ) : (
        <ul aria-label="Usage by campus" className="glass divide-y divide-divider rounded-card">
          {colleges.map((c, i) => (
            <Row key={c.id} college={c} usage={usage[i]?.data} loading={usage[i]?.isPending ?? true} onMessage={setMessage} />
          ))}
        </ul>
      ))}
    </>
  );
}
