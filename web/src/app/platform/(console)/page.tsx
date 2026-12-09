"use client";

import Link from "next/link";
import { useState } from "react";
import { ChipGroup } from "@/components/chip-group";
import { AddCollege } from "@/components/platform/forms";
import { Failed, Loading, PageHead, Said, StatusPill, button } from "@/components/platform/parts";
import { relativeTime } from "@/lib/format";
import { usePlatform } from "@/lib/platform";

type Show = "all" | "active" | "paused";

/** Every campus on CampusVerse. Each row opens that campus's own page. */
export default function CampusesPage() {
  const platform = usePlatform();
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [show, setShow] = useState<Show>("all");
  const colleges = platform.data?.colleges ?? [];
  const active = colleges.filter((c) => c.active);
  const paused = colleges.length - active.length;
  const shown = colleges.filter((c) => show === "all" || (show === "active") === c.active);
  const totals: [string, number][] = [
    ["Campuses", colleges.length],
    ["Students", active.reduce((n, c) => n + c.students, 0)],
    ["Teachers", active.reduce((n, c) => n + c.teachers, 0)],
  ];

  return (
    <>
      <PageHead title="Campuses" about="Every campus on CampusVerse. Open one to see its admins, its limit and how much it's used.">
        <button onClick={() => { setAdding((a) => !a); setMessage(null); }} aria-expanded={adding} className={adding ? button.quiet : button.primary}>
          {adding ? "Close" : "Add a campus"}
        </button>
      </PageHead>

      <Said message={message} onClose={() => setMessage(null)} />
      {adding && <AddCollege onDone={(text) => { setAdding(false); if (text) setMessage(text); }} />}

      {platform.isPending && <Loading what="the campuses" />}
      {platform.isError && <Failed error={platform.error} fallback="Couldn't load the campuses." />}

      {platform.data && (
        <>
          <dl className="grid grid-cols-3 gap-3">
            {totals.map(([t, n]) => (
              <div key={t} className="glass rounded-card p-4">
                <dt className="text-caption font-semibold text-ink-2">{t}</dt>
                <dd className="text-title-1 font-bold tabular-nums">{n}</dd>
              </div>
            ))}
          </dl>

          {paused > 0 && (
            <ChipGroup label="Show" value={show} onChange={setShow} className="self-start"
              options={[{ value: "all", label: "All" }, { value: "active", label: `Active ${active.length}` }, { value: "paused", label: `Deactivated ${paused}` }]} />
          )}

          {colleges.length === 0 ? (
            <div className="glass rounded-card p-8 text-center">
              <p className="text-headline font-semibold">No campuses yet</p>
              <p className="mt-1 text-body text-ink-2">Add the first one, or approve a campus that asked to join.</p>
            </div>
          ) : (
            <ul aria-label="Campuses" className="glass divide-y divide-divider overflow-hidden rounded-card">
              {shown.map((c) => (
                <li key={c.id}>
                  <Link href={`/platform/colleges/${c.id}`}
                    className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4 hover:bg-fill focus-visible:bg-fill">
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 text-headline font-semibold">
                        {c.name}
                        {c.short_name && <span className="text-footnote font-semibold text-ink-3">{c.short_name}</span>}
                        <StatusPill active={c.active} />
                        {c.yours && <span className="rounded-full bg-accent/12 px-2 py-0.5 text-caption font-semibold text-accent-ink">Your campus</span>}
                      </p>
                      <p className="mt-0.5 text-footnote text-ink-2">
                        {c.admins.length === 0 ? "No admin yet" : c.admins.length === 1 ? `Admin: ${c.admins[0].name}` : `${c.admins.length} admins`}
                        {" · "}
                        {c.last_seen ? `Last sign-in ${relativeTime(c.last_seen)}` : "Nobody has signed in yet"}
                      </p>
                    </div>
                    <dl className="flex gap-6 text-right">
                      {([["Students", c.student_limit ? `${c.students} of ${c.student_limit}` : c.students], ["Teachers", c.teachers], ["People", c.people]] as const).map(([t, n]) => (
                        <div key={t}>
                          <dd className="text-headline font-bold tabular-nums">{n}</dd>
                          <dt className="text-caption text-ink-2">{t}</dt>
                        </div>
                      ))}
                    </dl>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}
