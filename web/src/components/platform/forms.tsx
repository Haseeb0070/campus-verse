"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Select } from "@/components/select";
import { apiFetch, errorDetail } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { type College, type CollegeAdmin, type CollegeRequest, type CollegeUsage } from "@/lib/platform";
import { FormShell, RollChoice, button, bytes, domainsOf, field, label, useCall, useZones } from "./parts";

/* The forms the platform pages share. Each saves one thing and tells the page what happened. */

type Done = (message?: string) => void;

/** A new campus with its first admin; with `request`, the same form approves that request. */
export function AddCollege({ onDone, request }: { onDone: Done; request?: CollegeRequest }) {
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

  const title = request ? `Approve ${request.college_name}` : "Add a campus";
  return (
    <form onSubmit={submit} noValidate aria-label={title}
      className={`arrive flex flex-col gap-4 ${request ? "border-t border-divider pt-4" : "glass rounded-card p-5"}`}>
      <div>
        <h2 className="text-headline font-semibold">{request ? "Approve and set up" : "Add a campus"}</h2>
        <p className="text-footnote text-ink-2">
          It starts empty. Its first admin gets an email to set a password, then adds their people, subjects and
          timetable themselves.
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
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => onDone()} className={button.quiet}>Cancel</button>
        <button type="submit" disabled={busy} className={button.primary}>
          {busy ? "Adding…" : request ? "Approve, add campus and invite admin" : "Add campus and invite admin"}
        </button>
      </div>
    </form>
  );
}

export function DeclineRequest({ request: r, onDone }: { request: CollegeRequest; onDone: Done }) {
  const [reason, setReason] = useState("");
  const { busy, error, call } = useCall(onDone);
  return (
    <FormShell title={`Decline ${r.college_name}`} busy={busy} error={error} action="Decline and email them" danger
      onCancel={() => onDone()}
      onSubmit={() => call(`/api/platform/requests/${r.id}/decline`, "POST", { reason },
        `${r.college_name}'s request is declined; ${r.contact_email} is told.`, "Couldn't decline it.")}>
      <label className={label}>
        Reason, sent to them (optional)
        <input value={reason} onChange={(e) => setReason(e.target.value)} className={field} maxLength={300}
          placeholder="We're only taking campuses in Lahore for now." />
      </label>
    </FormShell>
  );
}

export function EditCollege({ college: c, onDone }: { college: College; onDone: Done }) {
  const zones = useZones();
  const [name, setName] = useState(c.name);
  const [short, setShort] = useState(c.short_name);
  const [zone, setZone] = useState(c.timezone);
  const [domains, setDomains] = useState(c.email_domains.join(", "));
  const [rolls, setRolls] = useState<"one" | "two">(c.roll_numbers ?? "two");
  const { busy, error, call } = useCall(onDone);
  return (
    <FormShell title="Edit details" busy={busy} error={error} action="Save details" onCancel={() => onDone()}
      onSubmit={() => call(`/api/platform/colleges/${c.id}`, "PUT",
        { name, short_name: short, timezone: zone, email_domains: domainsOf(domains), roll_numbers: rolls }, `${name} is updated.`, "Couldn't save.")}>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={`${label} sm:col-span-2`}>Campus name<input value={name} onChange={(e) => setName(e.target.value)} className={field} /></label>
        <label className={label}>Short name<input value={short} onChange={(e) => setShort(e.target.value)} className={field} maxLength={32} /></label>
        <label className={label}>Time zone<Select value={zone} onChange={setZone} label="Time zone" className={field} options={zones} /></label>
        <label className={`${label} sm:col-span-2`}>
          Email domains
          <input value={domains} onChange={(e) => setDomains(e.target.value)} className={field} placeholder="college.edu.pk" />
          <span className="font-normal text-ink-3">For your reference only. Separate several with commas.</span>
        </label>
        <RollChoice value={rolls} onChange={setRolls} />
      </div>
    </FormShell>
  );
}

export function AddAdmin({ college: c, onDone }: { college: College; onDone: Done }) {
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [email, setEmail] = useState("");
  const { busy, error, call } = useCall(onDone);
  return (
    <FormShell title={`Add an admin to ${c.short_name || c.name}`} busy={busy} error={error} action="Invite admin" onCancel={() => onDone()}
      onSubmit={() => call(`/api/platform/colleges/${c.id}/admins`, "POST", { email, first_name: first, last_name: last },
        `${email.trim()} is invited as an admin of ${c.name}.`, "Couldn't add the admin.")}>
      <p className="text-footnote text-ink-2">A new account for this campus; they get an email to set a password.</p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className={label}>First name<input value={first} onChange={(e) => setFirst(e.target.value)} className={field} /></label>
        <label className={label}>Last name<input value={last} onChange={(e) => setLast(e.target.value)} className={field} /></label>
        <label className={label}>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} autoComplete="off" /></label>
      </div>
    </FormShell>
  );
}

/** The most active students a campus may have (a plan or a trial); empty for no limit. */
export function StudentLimit({ college: c, onDone, onCancel }: { college: College; onDone: Done; onCancel?: () => void }) {
  const [value, setValue] = useState(c.student_limit ? String(c.student_limit) : "");
  const { busy, error, call } = useCall(onDone);
  const limit = value.trim() ? Number(value.replace(/[^\d]/g, "")) : null;
  return (
    <FormShell title={`Student limit for ${c.short_name || c.name}`} busy={busy} error={error} action="Save limit" onCancel={onCancel}
      onSubmit={() => call(`/api/platform/colleges/${c.id}/limit`, "POST", { student_limit: limit },
        limit ? `${c.name} can have up to ${limit} students.` : `${c.name} has no student limit.`, "Couldn't save the limit.")}>
      <label className={`${label} max-w-xs`}>
        Most students allowed
        <input value={value} onChange={(e) => setValue(e.target.value)} className={field} inputMode="numeric" placeholder="No limit" />
      </label>
      <p className="text-footnote text-ink-2">
        Once {c.short_name || c.name} has this many active students, its admins can&apos;t add more. Nobody already in is
        removed. Teachers and staff aren&apos;t counted. Leave it empty for no limit.
      </p>
    </FormShell>
  );
}

/** Deactivating a campus (the API calls it pausing) shuts its people out and keeps everything;
 *  reactivating lets them back in. */
export function PauseCollege({ college: c, onDone }: { college: College; onDone: Done }) {
  const [reason, setReason] = useState("");
  const { busy, error, call } = useCall(onDone);
  if (!c.active) {
    return (
      <FormShell title={`Reactivate ${c.name}`} busy={busy} error={error} action="Reactivate campus" onCancel={() => onDone()}
        onSubmit={() => call(`/api/platform/colleges/${c.id}/pause`, "POST", { paused: false }, `${c.name} is active again.`, "Couldn't reactivate it.")}>
        <p className="text-footnote text-ink-2">Everyone at this campus can sign in again, and everything is as they left it.</p>
      </FormShell>
    );
  }
  return (
    <FormShell title={`Deactivate ${c.name}`} busy={busy} error={error} action="Deactivate campus" danger onCancel={() => onDone()}
      onSubmit={() => call(`/api/platform/colleges/${c.id}/pause`, "POST", { paused: true, reason }, `${c.name} is deactivated.`, "Couldn't deactivate it.")}>
      <p className="text-footnote text-ink-2">
        Everyone at this campus ({c.people} in all) is signed out and can&apos;t sign in until you reactivate it. Nothing is deleted.
      </p>
      <label className={label}>
        Reason (only you see it)
        <input value={reason} onChange={(e) => setReason(e.target.value)} className={field} maxLength={200} placeholder="Trial ended" />
      </label>
    </FormShell>
  );
}

/** One of a campus's admins, with a way back in for them: a new invite, or reactivation. */
export function AdminRow({ college: c, admin: a, onMessage }: { college: College; admin: CollegeAdmin; onMessage: (m: string) => void }) {
  const off = a.active === false;
  const { busy, error, call } = useCall((m) => m && onMessage(m));
  const state = off ? "Deactivated" : a.invited ? "Invited, no password yet" : a.last_login ? `Signed in ${relativeTime(a.last_login)}` : "Hasn't signed in yet";
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0">
        <p className={`text-body font-semibold ${off ? "text-ink-3 line-through" : ""}`}>{a.name}</p>
        <p className="truncate text-footnote text-ink-2">{a.email} · {state}</p>
        {error && <p role="alert" className="text-footnote text-danger-ink">{error}</p>}
      </div>
      {(off || a.invited) && (
        <button type="button" disabled={busy} className={button.quiet}
          onClick={() => call(`/api/platform/colleges/${c.id}/admins/${a.id}`, "POST", { action: off ? "reactivate" : "resend" },
            off ? `${a.name} can sign in again.` : `A new invite is on its way to ${a.email}.`, "Couldn't do that.")}>
          {busy ? "Working…" : off ? "Reactivate" : "Resend invite"}
        </button>
      )}
    </li>
  );
}

/** How much a campus uses CampusVerse: people, sign-ins, the last 30 days and storage. */
export function UsageGrid({ usage: u }: { usage: CollegeUsage }) {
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
    <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
      {groups.map(([title, rows]) => (
        <dl key={title} className="flex flex-col gap-1.5">
          <p className="text-caption font-semibold text-ink-3">{title}</p>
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
