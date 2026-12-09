"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { AddAdmin, AdminRow, EditCollege, PauseCollege, StudentLimit, UsageGrid } from "@/components/platform/forms";
import { Card, Failed, Loading, PageHead, Said, StatusPill, button } from "@/components/platform/parts";
import { formatDateTime, relativeTime } from "@/lib/format";
import { useCollegeUsage, usePlatform } from "@/lib/platform";

type Open = null | "edit" | "admin" | "limit" | "pause";

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

const BACK = { href: "/platform", label: "Campuses" };

/** One campus: its details, its admins, its student limit, how much it's used, and deactivating it. */
export default function CampusPage() {
  const id = Number(useParams<{ id: string }>().id);
  const platform = usePlatform();
  const c = platform.data?.colleges.find((x) => x.id === id);
  const usage = useCollegeUsage(id, !!c);
  const [open, setOpen] = useState<Open>(null);
  const [message, setMessage] = useState<string | null>(null);
  const toggle = (o: Open) => setOpen((x) => (x === o ? null : o));
  const done = (m?: string) => { setOpen(null); if (m) setMessage(m); };

  if (platform.isPending) return <Loading what="the campus" />;
  if (platform.isError) return <Failed error={platform.error} fallback="Couldn't load the campus." />;
  if (!c) {
    return (
      <>
        <PageHead title="Campus not found" back={BACK} />
        <p className="glass rounded-card p-6 text-body text-ink-2">There&apos;s no campus at this address. It may have been opened from an old link.</p>
      </>
    );
  }

  const details: [string, string][] = [
    ["Short name", c.short_name || "None"],
    ["Time zone", c.timezone.replace(/_/g, " ")],
    ["Email domains", c.email_domains.length ? c.email_domains.map((d) => `@${d}`).join(", ") : "None"],
    ["Roll numbers", c.roll_numbers === "one" ? "One roll number" : "University and class roll"],
    ["Added", formatDateTime(c.created_at)],
    ["Last sign-in", c.last_seen ? relativeTime(c.last_seen) : "Nobody yet"],
  ];

  return (
    <>
      <PageHead back={BACK}
        title={<span className="flex flex-wrap items-center gap-3">{c.name}<StatusPill active={c.active} /></span>}
        about={`${count(c.students, "student")}, ${count(c.teachers, "teacher")}, ${c.people === 1 ? "1 person" : `${c.people} people`} in all.${c.yours ? " This is your own campus." : ""}`} />

      <Said message={message} onClose={() => setMessage(null)} />

      {!c.active && (
        <p className="rounded-row bg-warning/18 px-4 py-3 text-footnote text-ink">
          Deactivated {c.paused_at ? relativeTime(c.paused_at) : ""}{c.paused_reason ? `: ${c.paused_reason}` : "."} Its people can&apos;t sign in until you reactivate it.
        </p>
      )}

      <Card title="Details" about="What the campus is called and how it's set up. Its own admins run everything inside it."
        action={<button onClick={() => toggle("edit")} aria-expanded={open === "edit"} className={button.quiet}>{open === "edit" ? "Close" : "Edit details"}</button>}>
        {open === "edit" ? <EditCollege college={c} onDone={done} /> : (
          <dl className="grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
            {details.map(([k, v]) => (
              <div key={k}>
                <dt className="text-caption text-ink-2">{k}</dt>
                <dd className="text-body font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
        )}
      </Card>

      <Card title="Admins" about="The people who run this campus. If one can't get in, send a new invite or reactivate them; if they've left, add another."
        action={<button onClick={() => toggle("admin")} aria-expanded={open === "admin"} className={button.quiet}>{open === "admin" ? "Close" : "Add an admin"}</button>}>
        {c.admins.length === 0 ? (
          <p className="text-body text-ink-2">This campus has no admin yet. Add one so somebody can set it up.</p>
        ) : (
          <ul className="-my-3 divide-y divide-divider">
            {c.admins.map((a) => <AdminRow key={a.id} college={c} admin={a} onMessage={setMessage} />)}
          </ul>
        )}
        {open === "admin" && <AddAdmin college={c} onDone={done} />}
      </Card>

      <Card title="Student limit"
        about={c.student_limit
          ? `Up to ${c.student_limit} active students; ${c.students} are in.`
          : "No limit: this campus can add as many students as it likes."}
        action={<button onClick={() => toggle("limit")} aria-expanded={open === "limit"} className={button.quiet}>{open === "limit" ? "Close" : c.student_limit ? "Change limit" : "Set a limit"}</button>}>
        {open === "limit" && <StudentLimit college={c} onDone={done} onCancel={() => setOpen(null)} />}
      </Card>

      <Card title="Usage" about="Who signs in, what the campus did in the last 30 days, and the files it keeps.">
        {usage.isPending && <p className="text-footnote text-ink-2" aria-busy="true">Counting…</p>}
        {usage.isError && <p role="alert" className="text-footnote text-danger-ink">Couldn&apos;t load the usage.</p>}
        {usage.data && <UsageGrid usage={usage.data} />}
      </Card>

      {c.yours ? (
        <Card title="Deactivate" about="This is your own campus, so it can't be deactivated from your account.">{null}</Card>
      ) : (
        <Card title={c.active ? "Deactivate this campus" : "Reactivate this campus"}
          about={c.active
            ? "Signs everyone at this campus out and stops them signing in, until you reactivate it. Nothing is deleted: its people, classes and files stay as they are."
            : "Lets this campus's people sign in again. Everything is as they left it."}
          action={<button onClick={() => toggle("pause")} aria-expanded={open === "pause"}
            className={open === "pause" ? button.quiet : c.active ? `${button.quiet} text-danger-ink` : button.primary}>
            {open === "pause" ? "Close" : c.active ? "Deactivate…" : "Reactivate…"}
          </button>}>
          {open === "pause" && <PauseCollege college={c} onDone={done} />}
        </Card>
      )}
    </>
  );
}
