"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { ChipGroup } from "@/components/chip-group";
import { PageTitle } from "@/components/page-title";
import { Select } from "@/components/select";
import { apiFetch, errorDetail } from "@/lib/api";
import { formatDateTime, relativeTime } from "@/lib/format";
import { type College, type CollegeRequest, useCollegeRequests, useCollegeUsage, usePlatform } from "@/lib/platform";
import { useMe } from "@/lib/queries";

const field =
  "h-11 w-full rounded-control border border-transparent bg-[var(--cv-bg)] px-3 text-body outline-none focus:border-accent";
const label = "flex flex-col gap-1.5 text-footnote font-semibold text-ink-2";

function useZones() {
  return useMemo(() => {
    let zones: string[] = ["Asia/Karachi"];
    try {
      zones = (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf("timeZone");
    } catch {
      // Older browsers: Karachi only, the usual one.
    }
    return zones.map((z) => ({ value: z, label: z.replace(/_/g, " ") }));
  }, []);
}

/** How the campus numbers its students; the admin can change it later from Sections & subjects. */
function RollChoice({ value, onChange }: { value: "one" | "two"; onChange: (v: "one" | "two") => void }) {
  return (
    <div className={`${label} sm:col-span-2`}>
      Roll numbers
      <ChipGroup label="Roll numbers" value={value} onChange={onChange} className="self-start"
        options={[{ value: "two", label: "University and class roll" }, { value: "one", label: "One roll number" }]} />
      <span className="font-normal text-ink-3">
        {value === "one" ? "A university: each student has one roll number." : "An affiliated college: the university's roll number and the college's own class roll."}
      </span>
    </div>
  );
}

const domainsOf = (text: string) => text.split(/[\s,;]+/).map((d) => d.trim()).filter(Boolean);

/**
 * The platform console: whoever runs CampusVerse sees every college, adds new ones with their
 * first admin, keeps their details and email domains, and can pause one. Each college's own
 * admins run everything inside it from Manage.
 */
export default function PlatformPage() {
  const me = useMe().data;
  const platform = usePlatform(!!me?.platform_owner);
  const requests = useCollegeRequests(!!me?.platform_owner);
  const waiting = (requests.data ?? []).filter((r) => r.status === "waiting");
  const answered = (requests.data ?? []).filter((r) => r.status !== "waiting");
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const colleges = platform.data?.colleges ?? [];
  const active = colleges.filter((c) => c.active);
  const totals = {
    colleges: colleges.length,
    students: active.reduce((n, c) => n + c.students, 0),
    teachers: active.reduce((n, c) => n + c.teachers, 0),
  };

  if (me && !me.platform_owner) {
    return (
      <p className="glass mx-auto max-w-xl rounded-card p-6 text-body">
        The platform console is only for whoever runs CampusVerse itself.
      </p>
    );
  }

  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-body font-semibold text-ink-2">CampusVerse</p>
          <PageTitle className="mt-1 text-large-title font-bold" text="Platform" />
        </div>
        <button onClick={() => { setAdding((a) => !a); setMessage(null); }} aria-expanded={adding}
          className="press h-10 rounded-full bg-accent px-4 text-footnote font-semibold text-on-accent max-sm:h-11">
          {adding ? "Close" : "Add a campus"}
        </button>
      </header>

      {platform.data && (
        <div className="grid grid-cols-3 gap-3">
          {([["Campuses", totals.colleges], ["Students", totals.students], ["Teachers", totals.teachers]] as const).map(([t, n]) => (
            <div key={t} className="glass rounded-[20px] p-4">
              <p className="text-caption font-semibold text-ink-2">{t}</p>
              <p className="text-title-1 font-bold tabular-nums">{n}</p>
            </div>
          ))}
        </div>
      )}

      {message && <p role="status" className="glass rounded-row px-4 py-3 text-footnote text-success-ink">{message}</p>}
      {adding && <AddCollege onDone={(text) => { setAdding(false); if (text) setMessage(text); }} />}

      {(waiting.length > 0 || answered.length > 0) && (
        <section aria-labelledby="requests-h" className="flex flex-col gap-3">
          <h2 id="requests-h" className="text-title-3 font-bold">
            Requests <span className="text-ink-3">{waiting.length ? `${waiting.length} waiting` : "none waiting"}</span>
          </h2>
          <ul className="flex flex-col gap-3">
            {waiting.map((r) => <RequestCard key={r.id} request={r} onMessage={setMessage} />)}
          </ul>
          {answered.length > 0 && (
            <details className="glass rounded-card px-5 py-3 text-footnote text-ink-2">
              <summary className="cursor-pointer font-semibold text-ink">Answered requests ({answered.length})</summary>
              <ul className="mt-2 flex flex-col gap-1.5">
                {answered.map((r) => (
                  <li key={r.id}>
                    <span className="font-semibold text-ink">{r.college_name}</span> · {r.contact_name} ({r.contact_email}) ·{" "}
                    {r.status === "approved" ? "Approved" : "Declined"}
                    {r.decided_at ? ` ${relativeTime(r.decided_at)}` : ""}
                    {r.decline_reason ? `: ${r.decline_reason}` : ""}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {colleges.length > 0 && <h2 className="text-title-3 font-bold">Campuses</h2>}
      {platform.isPending && me?.platform_owner && <p className="text-body text-ink-2">Loading…</p>}
      {platform.isError && <p role="alert" className="glass rounded-card p-6 text-body">{errorDetail(platform.error, "Couldn't load the campuses.")}</p>}

      <ul className="flex flex-col gap-4">
        {colleges.map((c) => <CollegeCard key={c.id} college={c} onMessage={setMessage} />)}
      </ul>
    </div>
  );
}

function AddCollege({ onDone, request }: { onDone: (message?: string) => void; request?: CollegeRequest }) {
  const queryClient = useQueryClient();
  const zones = useZones();
  const [first, ...rest] = (request?.contact_name ?? "").trim().split(/\s+/);
  const [f, setF] = useState({ name: request?.college_name ?? "", short_name: "", timezone: "Asia/Karachi",
    domains: request?.email_domain ?? "", admin_email: request?.contact_email ?? "",
    admin_first_name: first ?? "", admin_last_name: rest.join(" ") });
  const [rolls, setRolls] = useState<"one" | "two">("two");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (v: string) => setF((x) => ({ ...x, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) return setError("Enter the campus's name.");
    if (!f.admin_email.trim() || !f.admin_first_name.trim()) return setError("Enter the first admin's name and email.");
    setBusy(true);
    setError(null);
    try {
      await apiFetch<unknown>(request ? `/api/platform/requests/${request.id}/approve` : "/api/platform/colleges", {
        method: "POST",
        body: JSON.stringify({ name: f.name, short_name: f.short_name, timezone: f.timezone,
          email_domains: domainsOf(f.domains), admin_email: f.admin_email,
          admin_first_name: f.admin_first_name, admin_last_name: f.admin_last_name, roll_numbers: rolls }),
      });
      await queryClient.invalidateQueries({ queryKey: ["platform"] });
      onDone(`${f.name.trim()} is added. ${f.admin_email.trim()} has an email with a link to set their password.`);
    } catch (err) {
      setError(errorDetail(err, "Couldn't add the campus."));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className={`arrive flex flex-col gap-4 rounded-card p-6 ${request ? "bg-fill" : "glass"}`}
      aria-label={request ? `Approve ${request.college_name}` : "Add a campus"}>
      <div>
        <h2 className="text-headline font-semibold">{request ? "Approve and set up" : "Add a campus"}</h2>
        <p className="text-footnote text-ink-2">
          It starts empty. Its first admin gets an email to set a password, then adds their people, subjects and
          timetable from Manage.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={`${label} sm:col-span-2`}>
          Campus name
          <input value={f.name} onChange={(e) => set("name")(e.target.value)} className={field} placeholder="Government College of Science, Faisalabad" />
        </label>
        <label className={label}>
          Short name
          <input value={f.short_name} onChange={(e) => set("short_name")(e.target.value)} className={field} placeholder="GCSF" maxLength={32} />
        </label>
        <label className={label}>
          Time zone
          <Select value={f.timezone} onChange={set("timezone")} label="Time zone" className={field} options={zones} />
        </label>
        <label className={`${label} sm:col-span-2`}>
          Email domains
          <input value={f.domains} onChange={(e) => set("domains")(e.target.value)} className={field} placeholder="college.edu.pk" />
          <span className="font-normal text-ink-3">Optional, for your reference only: email never decides who belongs to which campus. Separate several with commas.</span>
        </label>
        <RollChoice value={rolls} onChange={setRolls} />
        <p className="text-footnote font-semibold text-ink sm:col-span-2">First admin</p>
        <label className={label}>
          First name
          <input value={f.admin_first_name} onChange={(e) => set("admin_first_name")(e.target.value)} className={field} />
        </label>
        <label className={label}>
          Last name
          <input value={f.admin_last_name} onChange={(e) => set("admin_last_name")(e.target.value)} className={field} />
        </label>
        <label className={`${label} sm:col-span-2`}>
          Email
          <input type="email" value={f.admin_email} onChange={(e) => set("admin_email")(e.target.value)} className={field}
            placeholder="admin@college.edu.pk" autoComplete="off" />
        </label>
      </div>
      {error && <p role="alert" className="text-footnote text-danger-ink">{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={() => onDone()} className="press h-11 rounded-full bg-fill-strong px-5 text-body font-semibold">Cancel</button>
        <button type="submit" disabled={busy} className="press h-11 rounded-full bg-accent px-5 text-body font-semibold text-on-accent disabled:opacity-60">
          {busy ? "Adding…" : request ? "Approve, add campus and invite admin" : "Add campus and invite admin"}
        </button>
      </div>
    </form>
  );
}

function RequestCard({ request: r, onMessage }: { request: CollegeRequest; onMessage: (m: string) => void }) {
  const [panel, setPanel] = useState<null | "approve" | "decline">(null);
  const [reason, setReason] = useState("");
  const done = (m?: string) => { setPanel(null); if (m) onMessage(m); };
  const { busy, error, call } = useCall(done);
  return (
    <li className="glass flex flex-col gap-3 rounded-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-headline font-semibold">{r.college_name}</p>
          <p className="text-footnote text-ink-2">
            {[r.city, r.students ? `about ${r.students} students` : "", r.email_domain ? `@${r.email_domain}` : ""].filter(Boolean).join(" · ") || "No details"}
          </p>
          <p className="mt-1 text-footnote text-ink">
            {r.contact_name}{r.contact_role ? `, ${r.contact_role}` : ""} ·{" "}
            <a href={`mailto:${r.contact_email}`} className="text-accent-ink hover:underline">{r.contact_email}</a>
            {r.contact_phone ? ` · ${r.contact_phone}` : ""}
          </p>
          {r.message && <p className="mt-2 whitespace-pre-line text-body">{r.message}</p>}
          <p className="mt-1 text-caption text-ink-3">Asked {relativeTime(r.created_at)}</p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setPanel((p) => (p === "approve" ? null : "approve"))} aria-expanded={panel === "approve"}
            className="press h-9 rounded-full bg-accent px-4 text-footnote font-semibold text-on-accent max-sm:h-11">Approve</button>
          <button onClick={() => setPanel((p) => (p === "decline" ? null : "decline"))} aria-expanded={panel === "decline"}
            className="press h-9 rounded-full bg-fill-strong px-4 text-footnote font-semibold text-danger-ink max-sm:h-11">Decline</button>
        </div>
      </div>
      {panel === "approve" && <AddCollege request={r} onDone={done} />}
      {panel === "decline" && (
        <PanelShell title={`Decline ${r.college_name}?`} busy={busy} error={error} action="Decline and email them" danger
          onCancel={() => setPanel(null)}
          onSubmit={() => call(`/api/platform/requests/${r.id}/decline`, "POST", { reason },
            `${r.college_name}'s request is declined; ${r.contact_email} is told.`, "Couldn't decline it.")}>
          <label className={label}>
            Reason, sent to them (optional)
            <input value={reason} onChange={(e) => setReason(e.target.value)} className={field} maxLength={300}
              placeholder="We're only taking campuses in Lahore for now." />
          </label>
        </PanelShell>
      )}
    </li>
  );
}

type Panel = null | "usage" | "edit" | "limit" | "admin" | "pause";

function bytes(n: number) {
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** How much a college uses CampusVerse, for plans and pricing later. */
function Usage({ college: c }: { college: College }) {
  const usage = useCollegeUsage(c.id, true);
  const u = usage.data;
  if (usage.isPending) return <p className="rounded-row bg-fill p-4 text-footnote text-ink-2">Counting…</p>;
  if (!u) return <p role="alert" className="rounded-row bg-fill p-4 text-footnote text-danger-ink">{errorDetail(usage.error, "Couldn't load the usage.")}</p>;
  const people = u.students + u.teachers + u.staff;
  const groups: [string, [string, string][]][] = [
    ["People", [
      ["Students", u.student_limit ? `${u.students} of ${u.student_limit}` : String(u.students)],
      ["Teachers", String(u.teachers)],
      ["Staff", String(u.staff)],
    ]],
    ["Signing in", [
      ["Last 7 days", `${u.signed_in_7_days} of ${people}`],
      ["Last 30 days", `${u.signed_in_30_days} of ${people}`],
      ["Never yet", String(u.never_signed_in)],
    ]],
    ["Last 30 days", [
      ["Messages", String(u.messages_30_days)],
      ["Notices", String(u.notices_30_days)],
      ["Feed posts", String(u.posts_30_days)],
      ["Work handed in", String(u.submissions_30_days)],
      ["Registers taken", String(u.attendance_30_days)],
    ]],
    ["Storage", [
      ["Files", String(u.files)],
      ["Space used", bytes(u.storage_bytes)],
    ]],
  ];
  return (
    <div className="arrive grid grid-cols-1 gap-3 rounded-row bg-fill p-4 sm:grid-cols-2 lg:grid-cols-4">
      {groups.map(([title, rows]) => (
        <dl key={title} className="flex flex-col gap-1">
          <p className="mb-0.5 text-caption font-semibold uppercase tracking-wide text-ink-3">{title}</p>
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 text-footnote">
              <dt className="text-ink-2">{k}</dt>
              <dd className="font-semibold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      ))}
    </div>
  );
}

function StudentLimit({ college: c, onDone }: { college: College; onDone: (m?: string) => void }) {
  const [value, setValue] = useState(c.student_limit ? String(c.student_limit) : "");
  const { busy, error, call } = useCall(onDone);
  const limit = value.trim() ? Number(value.replace(/[^\d]/g, "")) : null;
  return (
    <PanelShell title="Student limit" busy={busy} error={error} action="Save limit" onCancel={() => onDone()}
      onSubmit={() => call(`/api/platform/colleges/${c.id}/limit`, "POST", { student_limit: limit },
        limit ? `${c.name} can have up to ${limit} students.` : `${c.name} has no student limit.`, "Couldn't save the limit.")}>
      <p className="text-footnote text-ink-2">
        For a plan or a trial: once {c.name} has this many active students, its admins can&apos;t add more. Nobody
        already in is removed. Teachers and staff aren&apos;t counted. Leave it empty for no limit.
      </p>
      <label className={label}>
        Most students allowed
        <input value={value} onChange={(e) => setValue(e.target.value)} className={field} inputMode="numeric" placeholder="No limit" />
      </label>
    </PanelShell>
  );
}


function CollegeCard({ college: c, onMessage }: { college: College; onMessage: (m: string) => void }) {
  const [panel, setPanel] = useState<Panel>(null);
  const toggle = (p: Panel) => setPanel((x) => (x === p ? null : p));
  const seen = c.last_seen ? `Last sign-in ${relativeTime(c.last_seen)}` : "Nobody has signed in yet";

  return (
    <li className={`glass flex flex-col gap-3 rounded-card p-5 ${c.active ? "" : "opacity-90"}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-title-3 font-bold">
            {c.name}
            {c.short_name && <span className="text-body font-semibold text-ink-3">{c.short_name}</span>}
            {c.yours && <span className="rounded-full bg-accent/12 px-2 py-0.5 text-caption font-semibold text-accent-ink">Your campus</span>}
            <span className={`rounded-full px-2 py-0.5 text-caption font-semibold ${c.active ? "bg-success/15 text-success-ink" : "bg-warning/18 text-ink"}`}>
              {c.active ? "Active" : "Paused"}
            </span>
          </h2>
          <p className="mt-1 text-footnote text-ink-2">
            {c.email_domains.length ? c.email_domains.map((d) => `@${d}`).join(", ") : "No email domain"} · {c.timezone.replace(/_/g, " ")} · Added {formatDateTime(c.created_at)}
          </p>
          {!c.active && (
            <p className="mt-1 text-footnote text-ink">
              Paused {c.paused_at ? relativeTime(c.paused_at) : ""}{c.paused_reason ? `: ${c.paused_reason}` : "."} Its people can&apos;t sign in.
            </p>
          )}
        </div>
        <div className="flex gap-4 text-right">
          {([["Students", c.student_limit ? `${c.students}/${c.student_limit}` : c.students], ["Teachers", c.teachers], ["People", c.people]] as const).map(([t, n]) => (
            <div key={t}>
              <p className="text-title-2 font-bold tabular-nums">{n}</p>
              <p className="text-caption text-ink-2">{t}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-3">
        <p className="text-footnote text-ink-2">
          <span className="font-semibold text-ink">Admins: </span>
          {c.admins.length === 0 ? "none yet" : c.admins.map((a) => (
            <AdminChip key={a.id} college={c} admin={a} onMessage={onMessage} />
          ))}
          <span className="text-ink-3"> · {seen}</span>
        </p>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => toggle("usage")} aria-expanded={panel === "usage"} className="press h-9 rounded-full bg-fill-strong px-3.5 text-footnote font-semibold max-sm:h-11">Usage</button>
          <button onClick={() => toggle("edit")} aria-expanded={panel === "edit"} className="press h-9 rounded-full bg-fill-strong px-3.5 text-footnote font-semibold max-sm:h-11">Edit details</button>
          <button onClick={() => toggle("limit")} aria-expanded={panel === "limit"} className="press h-9 rounded-full bg-fill-strong px-3.5 text-footnote font-semibold max-sm:h-11">
            {c.student_limit ? `Limit ${c.student_limit}` : "Student limit"}
          </button>
          <button onClick={() => toggle("admin")} aria-expanded={panel === "admin"} className="press h-9 rounded-full bg-fill-strong px-3.5 text-footnote font-semibold max-sm:h-11">Add an admin</button>
          {!c.yours && (
            <button onClick={() => toggle("pause")} aria-expanded={panel === "pause"}
              className={`press h-9 rounded-full px-3.5 text-footnote font-semibold ${c.active ? "text-danger-ink" : "bg-success/15 text-success-ink"}`}>
              {c.active ? "Pause" : "Resume"}
            </button>
          )}
        </div>
      </div>

      {panel === "usage" && <Usage college={c} />}
      {panel === "limit" && <StudentLimit college={c} onDone={(m) => { setPanel(null); if (m) onMessage(m); }} />}
      {panel === "edit" && <EditCollege college={c} onDone={(m) => { setPanel(null); if (m) onMessage(m); }} />}
      {panel === "admin" && <AddAdmin college={c} onDone={(m) => { setPanel(null); if (m) onMessage(m); }} />}
      {panel === "pause" && <PauseCollege college={c} onDone={(m) => { setPanel(null); if (m) onMessage(m); }} />}
    </li>
  );
}

function useCall(onDone: (m?: string) => void) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function call(path: string, method: string, body: unknown, done: string, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(path, { method, body: JSON.stringify(body) });
      await queryClient.invalidateQueries({ queryKey: ["platform"] });
      onDone(done);
    } catch (err) {
      setError(errorDetail(err, fallback));
      setBusy(false);
    }
  }
  return { busy, error, call };
}

function PanelShell({ title, children, error, busy, action, onCancel, onSubmit, danger }: {
  title: string; children: React.ReactNode; error: string | null; busy: boolean; action: string;
  onCancel: () => void; onSubmit: () => void; danger?: boolean;
}) {
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }} noValidate className="arrive flex flex-col gap-3 rounded-row bg-fill p-4" aria-label={title}>
      <p className="text-headline font-semibold">{title}</p>
      {children}
      {error && <p role="alert" className="text-footnote text-danger-ink">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} className="press h-10 rounded-full bg-fill-strong px-4 text-footnote font-semibold max-sm:h-11">Cancel</button>
        <button type="submit" disabled={busy}
          className={`press h-10 rounded-full px-4 text-footnote font-semibold disabled:opacity-60 ${danger ? "bg-danger text-white" : "bg-accent text-on-accent"}`}>
          {busy ? "Saving…" : action}
        </button>
      </div>
    </form>
  );
}

function EditCollege({ college: c, onDone }: { college: College; onDone: (m?: string) => void }) {
  const zones = useZones();
  const [name, setName] = useState(c.name);
  const [short, setShort] = useState(c.short_name);
  const [zone, setZone] = useState(c.timezone);
  const [domains, setDomains] = useState(c.email_domains.join(", "));
  const [rolls, setRolls] = useState<"one" | "two">(c.roll_numbers ?? "two");
  const { busy, error, call } = useCall(onDone);
  return (
    <PanelShell title="Edit details" busy={busy} error={error} action="Save" onCancel={() => onDone()}
      onSubmit={() => call(`/api/platform/colleges/${c.id}`, "PUT",
        { name, short_name: short, timezone: zone, email_domains: domainsOf(domains), roll_numbers: rolls }, `${name} is updated.`, "Couldn't save.")}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={`${label} sm:col-span-2`}>Campus name<input value={name} onChange={(e) => setName(e.target.value)} className={field} /></label>
        <label className={label}>Short name<input value={short} onChange={(e) => setShort(e.target.value)} className={field} maxLength={32} /></label>
        <label className={label}>Time zone<Select value={zone} onChange={setZone} label="Time zone" className={field} options={zones} /></label>
        <label className={`${label} sm:col-span-2`}>Email domains<input value={domains} onChange={(e) => setDomains(e.target.value)} className={field} placeholder="college.edu.pk" /></label>
        <RollChoice value={rolls} onChange={setRolls} />
      </div>
    </PanelShell>
  );
}

function AddAdmin({ college: c, onDone }: { college: College; onDone: (m?: string) => void }) {
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const { busy, error, call } = useCall(onDone);
  return (
    <PanelShell title={`Add an admin to ${c.short_name || c.name}`} busy={busy} error={error} action="Invite admin" onCancel={() => onDone()}
      onSubmit={() => call(`/api/platform/colleges/${c.id}/admins`, "POST", { email, first_name: first, last_name: last },
        `${email.trim()} is invited as an admin of ${c.name}.`, "Couldn't add the admin.")}>
      <p className="text-footnote text-ink-2">A new account for this campus; they get an email to set a password.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className={label}>First name<input value={first} onChange={(e) => setFirst(e.target.value)} className={field} /></label>
        <label className={label}>Last name<input value={last} onChange={(e) => setLast(e.target.value)} className={field} /></label>
        <label className={label}>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} autoComplete="off" /></label>
      </div>
    </PanelShell>
  );
}

function PauseCollege({ college: c, onDone }: { college: College; onDone: (m?: string) => void }) {
  const [reason, setReason] = useState("");
  const { busy, error, call } = useCall(onDone);
  if (!c.active) {
    return (
      <PanelShell title={`Resume ${c.name}?`} busy={busy} error={error} action="Resume" onCancel={() => onDone()}
        onSubmit={() => call(`/api/platform/colleges/${c.id}/pause`, "POST", { paused: false }, `${c.name} is active again.`, "Couldn't resume it.")}>
        <p className="text-footnote text-ink-2">Its {c.people} people can sign in again, and everything is as they left it.</p>
      </PanelShell>
    );
  }
  return (
    <PanelShell title={`Pause ${c.name}?`} busy={busy} error={error} action="Pause campus" danger onCancel={() => onDone()}
      onSubmit={() => call(`/api/platform/colleges/${c.id}/pause`, "POST", { paused: true, reason }, `${c.name} is paused.`, "Couldn't pause it.")}>
      <p className="text-footnote text-ink-2">
        All {c.people} people are signed out and can&apos;t sign in until you resume it. Nothing is deleted.
      </p>
      <label className={label}>
        Reason (only you see it)
        <input value={reason} onChange={(e) => setReason(e.target.value)} className={field} maxLength={200} placeholder="Trial ended" />
      </label>
    </PanelShell>
  );
}

/** One of a college's admins, with a way back in for them: a new invite, or reactivation. */
function AdminChip({ college: c, admin: a, onMessage }: {
  college: College; admin: College["admins"][number]; onMessage: (m: string) => void;
}) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const off = a.active === false;
  async function help(action: "resend" | "reactivate") {
    setBusy(true);
    try {
      await apiFetch(`/api/platform/colleges/${c.id}/admins/${a.id}`, { method: "POST", body: JSON.stringify({ action }) });
      await queryClient.invalidateQueries({ queryKey: ["platform"] });
      onMessage(action === "resend" ? `A new invite is on its way to ${a.email}.` : `${a.name} can sign in again.`);
    } catch (err) {
      onMessage(errorDetail(err, "Couldn't do that."));
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="mr-2 inline-flex items-center gap-1.5">
      <span className={off ? "text-ink-3 line-through" : ""}>{a.name} ({a.email}{a.invited ? ", invited" : ""}{off ? ", deactivated" : ""})</span>
      {(off || a.invited) && (
        <button type="button" disabled={busy} onClick={() => help(off ? "reactivate" : "resend")}
          className="press h-7 rounded-full bg-fill-strong px-2.5 text-caption font-semibold text-accent-ink disabled:opacity-60">
          {off ? "Reactivate" : "Resend invite"}
        </button>
      )}
    </span>
  );
}
