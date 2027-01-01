"use client";

import { ChipGroup } from "@/components/chip-group";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { apiFetch, errorDetail } from "@/lib/api";
import { relativeTime } from "@/lib/format";
import { type ManagedPerson, roleLabel, useDepartments, usePeople } from "@/lib/manage";
import { useMe } from "@/lib/queries";
import { Select } from "@/components/select";
import { PageTitle } from "@/components/page-title";
import { Loading } from "@/components/skeleton";

const kinds = [
  { value: "", label: "Everyone" },
  { value: "student", label: "Students" },
  { value: "teacher", label: "Teachers" },
  { value: "staff", label: "Staff" },
];

const field =
  "h-11 w-full rounded-control border border-transparent bg-fill px-3 text-body outline-none focus:border-accent";

export default function PeoplePage() {
  const [q, setQ] = useState("");
  // A link from search opens the list already searched (?q=).
  useEffect(() => {
    const fromLink = new URLSearchParams(window.location.search).get("q");
    if (fromLink) setQ(fromLink);
  }, []);
  const [kind, setKind] = useState("");
  const [inviting, setInviting] = useState(false);
  const people = usePeople(q.trim(), kind);

  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-body font-semibold text-ink-2">Accounts, invites and roles</p>
          <PageTitle className="mt-1 text-large-title font-bold" text="People" />
        </div>
        <span className="flex flex-wrap items-center gap-2">
        <a href={`/api/manage/people.csv${kind ? `?kind=${kind}` : ""}`} download className="press inline-flex h-9 items-center rounded-full bg-fill-strong px-3.5 text-footnote font-semibold max-sm:h-11">
          Download (Excel)
        </a>
        <button
          onClick={() => setInviting((v) => !v)}
          aria-expanded={inviting}
          className="press h-11 rounded-full bg-accent px-5 text-body font-semibold text-on-accent"
        >
          Invite someone
        </button>
        </span>
      </header>

      {inviting && <InviteForm onDone={() => setInviting(false)} />}

      <div className="flex flex-wrap items-center gap-3">
        <label className="min-w-[16rem] flex-1">
          <span className="sr-only">Search people</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name or email"
            className={`${field} glass`}
          />
        </label>
        <ChipGroup label="Filter" value={kind} onChange={setKind} options={kinds} />
      </div>

      <section aria-label="People" className="glass rounded-card p-3">
        {people.isPending && <Loading rows={4} />}
        {people.data?.length === 0 && <p className="p-3 text-body text-ink-2">No one matches.</p>}
        <ul className="stagger flex flex-col">
          {people.data?.map((p) => (
            <PersonRow key={p.id} person={p} />
          ))}
        </ul>
      </section>
    </>
  );
}

function InviteForm({ onDone }: { onDone: () => void }) {
  const oneNumber = useMe().data?.institution?.roll_numbers === "one";
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [first, setFirst] = useState("");
  const [last, setLast] = useState("");
  const [kind, setKind] = useState("student");
  const [uniRoll, setUniRoll] = useState("");
  const [collegeRoll, setCollegeRoll] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !first.trim()) return setError("Enter an email and a first name.");
    setBusy(true);
    setError(null);
    try {
      await apiFetch("/api/manage/people", {
        method: "POST",
        body: JSON.stringify({ email, first_name: first, last_name: last, kind, external_id: uniRoll, college_roll: collegeRoll }),
      });
      await queryClient.invalidateQueries({ queryKey: ["manage"] });
      onDone();
    } catch (err) {
      setError(errorDetail(err, "Couldn't send the invite."));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="glass arrive flex flex-col gap-4 rounded-card p-6">
      <div>
        <h2 className="text-headline font-semibold">Invite someone</h2>
        <p className="text-footnote text-ink-2">
          They get an email with a link to set their password. Choosing &ldquo;teacher&rdquo; doesn&apos;t give them
          any sections, subjects or roles; assign those separately.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5 text-footnote font-semibold text-ink-2">
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={field}
            placeholder="name@university.edu" autoComplete="off" />
        </label>
        <label className="flex flex-col gap-1.5 text-footnote font-semibold text-ink-2">
          They are a
          <Select value={kind} onChange={setKind} label="They are a" className={field} options={[
            { value: "student", label: "Student" },
            { value: "teacher", label: "Teacher" },
            { value: "staff", label: "Staff member" },
          ]} />
        </label>
        <label className="flex flex-col gap-1.5 text-footnote font-semibold text-ink-2">
          First name
          <input value={first} onChange={(e) => setFirst(e.target.value)} className={field} />
        </label>
        <label className="flex flex-col gap-1.5 text-footnote font-semibold text-ink-2">
          Last name
          <input value={last} onChange={(e) => setLast(e.target.value)} className={field} />
        </label>
        {kind === "student" && (
          <>
            {!oneNumber && (
              <label className="flex flex-col gap-1.5 text-footnote font-semibold text-ink-2">
                College roll number
                <input value={collegeRoll} onChange={(e) => setCollegeRoll(e.target.value)} className={field}
                  inputMode="numeric" placeholder="503" />
              </label>
            )}
            <label className="flex flex-col gap-1.5 text-footnote font-semibold text-ink-2">
              {oneNumber ? "Roll number" : "University roll number"}
              <input value={uniRoll} onChange={(e) => setUniRoll(e.target.value)} className={field}
                inputMode={oneNumber ? "text" : "numeric"} placeholder={oneNumber ? "BSCS-F23-045" : "126201"} />
            </label>
          </>
        )}
      </div>
      {error && <p role="alert" className="text-footnote text-danger-ink">{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" onClick={onDone} className="press h-11 rounded-full bg-fill-strong px-5 text-body font-semibold">
          Cancel
        </button>
        <button type="submit" disabled={busy}
          className="press h-11 rounded-full bg-accent px-5 text-body font-semibold text-on-accent disabled:opacity-60">
          {busy ? "Sending…" : "Send invite"}
        </button>
      </div>
    </form>
  );
}

function PersonRow({ person: p }: { person: ManagedPerson }) {
  const queryClient = useQueryClient();
  const me = useMe().data;
  const oneNumber = me?.institution?.roll_numbers === "one";
  const departments = useDepartments();
  const [mode, setMode] = useState<
    "idle" | "role" | "deactivate" | "edit" | "reset" | "confirm-reset" | "confirm-two-step" | "remove-role"
  >("idle");
  const [removing, setRemoving] = useState<ManagedPerson["roles"][number] | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetLink, setResetLink] = useState<string | null>(null);
  const [role, setRole] = useState("department_coordinator");
  const [dept, setDept] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function run(path: string, init: RequestInit = { method: "POST" }, done?: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await apiFetch(path, init);
      await queryClient.invalidateQueries({ queryKey: ["manage"] });
      setMode("idle");
      setRemoving(null);
      if (done) setNotice(done);
    } catch (err) {
      setError(errorDetail(err, "That didn't work. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ link: string }>(`/api/manage/people/${p.id}/password-reset`, { method: "POST" });
      setResetLink(res.link);
      setMode("reset");
    } catch (err) {
      setError(errorDetail(err, "Couldn't make a reset link. Try again."));
    } finally {
      setBusy(false);
    }
  }

  /** Opens one of the inline confirm rows (or closes it if it's already open). */
  function toggle(next: typeof mode) {
    setError(null);
    setMode(mode === next ? "idle" : next);
  }

  const status = !p.is_active
    ? { text: "Deactivated", cls: "bg-danger/12 text-danger-ink" }
    : p.invited
      ? { text: "Invited", cls: "bg-warning/18 text-ink" }
      : null;

  return (
    <li className="border-b border-divider p-3 last:border-0">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`grid size-10 shrink-0 place-items-center rounded-full text-footnote font-semibold ${
          p.is_active ? "bg-fill-strong" : "bg-fill text-ink-3"}`}>
          {p.initials}
        </span>
        <span className="min-w-[12rem] flex-1">
          <span className="flex flex-wrap items-center gap-2">
            <span className={`text-body font-semibold ${p.is_active ? "" : "text-ink-3"}`}>{p.name}</span>
            <span className="rounded-full bg-fill-strong px-2 py-0.5 text-caption font-semibold capitalize">{p.kind}</span>
            {status && <span className={`rounded-full px-2 py-0.5 text-caption font-semibold ${status.cls}`}>{status.text}</span>}
            {p.roles.map((r) => (
              <span key={r.id} className="inline-flex items-center gap-1 rounded-full bg-accent/12 py-0.5 pr-1 pl-2 text-caption font-semibold text-accent-ink">
                {roleLabel[r.role] ?? r.role}
                {r.department && ` · ${r.department}`}
                <button
                  onClick={() => { setRemoving(r); setError(null); setMode("remove-role"); }}
                  disabled={busy}
                  aria-label={`Remove ${roleLabel[r.role] ?? r.role} role from ${p.name}`}
                  className="relative grid size-4 place-items-center rounded-full after:absolute after:-inset-[14px] after:content-[''] hover:bg-accent/20"
                >
                  ×
                </button>
              </span>
            ))}
          </span>
          <span className="block text-footnote text-ink-2">
            {oneNumber ? (p.external_id ? `Roll ${p.external_id} · ` : "") : p.college_roll ? `Roll ${p.college_roll} · ` : ""}{p.email} · {p.sections} {p.sections === 1 ? "subject" : "subjects"} ·{" "}
            {p.last_login ? `last signed in ${relativeTime(p.last_login)}` : "never signed in"}
          </span>
        </span>
        <span className="flex flex-wrap gap-2 text-footnote font-semibold">
          {p.invited && p.is_active && (
            <button onClick={() => run(`/api/manage/people/${p.id}/resend-invite`, undefined, "Invite sent again.")}
              disabled={busy}
              className="press rounded-full bg-fill-strong px-3 py-1.5 inline-flex items-center justify-center disabled:opacity-60 max-sm:min-h-11">
              Resend invite
            </button>
          )}
          <button onClick={() => setMode(mode === "edit" ? "idle" : "edit")} aria-expanded={mode === "edit"}
            className="press rounded-full bg-fill-strong px-3 py-1.5 inline-flex items-center justify-center max-sm:min-h-11">
            Edit
          </button>
          <button onClick={() => setMode(mode === "role" ? "idle" : "role")} aria-expanded={mode === "role"}
            className="press rounded-full bg-fill-strong px-3 py-1.5 inline-flex items-center justify-center max-sm:min-h-11">
            Add role
          </button>
          {!p.invited && p.is_active && (
            <button
              onClick={() => toggle("confirm-reset")}
              aria-expanded={mode === "confirm-reset"}
              disabled={busy}
              className="press rounded-full bg-fill-strong px-3 py-1.5 inline-flex items-center justify-center disabled:opacity-60 max-sm:min-h-11"
            >
              Reset password
            </button>
          )}
          {p.two_step && (
            <button
              onClick={() => toggle("confirm-two-step")}
              aria-expanded={mode === "confirm-two-step"}
              disabled={busy}
              className="press rounded-full bg-fill-strong px-3 py-1.5 inline-flex items-center justify-center disabled:opacity-60 max-sm:min-h-11"
            >
              Reset two-step
            </button>
          )}
          {p.id !== me?.id &&
            (p.is_active ? (
              <button onClick={() => setMode("deactivate")} className="press rounded-full px-3 py-1.5 text-danger-ink hover:bg-danger/10 inline-flex items-center justify-center max-sm:min-h-11">
                Deactivate
              </button>
            ) : (
              <button onClick={() => run(`/api/manage/people/${p.id}/reactivate`, undefined, `${p.name} can sign in again.`)} disabled={busy}
                className="press rounded-full bg-fill-strong px-3 py-1.5 inline-flex items-center justify-center disabled:opacity-60 max-sm:min-h-11">
                {busy ? "Reactivating…" : "Reactivate"}
              </button>
            ))}
        </span>
      </div>

      {mode === "edit" && <EditPerson person={p} onDone={(msg) => { setMode("idle"); if (msg) setNotice(msg); }} />}

      {mode === "reset" && resetLink && (
        <div className="mt-3 flex flex-col gap-2 rounded-row bg-fill p-3 text-footnote">
          <span>
            A reset link was emailed to {p.email}. If email isn&apos;t set up yet, give them this link
            yourself. It works once and expires in a few days.
          </span>
          <span className="flex flex-wrap items-center gap-2">
            <input readOnly value={resetLink} onFocus={(e) => e.currentTarget.select()} aria-label="Reset link"
              className="h-9 min-w-0 flex-1 rounded-full bg-[var(--cv-bg)] px-3 font-mono text-caption outline-none" />
            <button
              onClick={() => navigator.clipboard?.writeText(resetLink).then(() => setNotice("Link copied."))}
              className="press rounded-full bg-accent px-3 py-1.5 font-semibold text-on-accent inline-flex items-center justify-center max-sm:min-h-11"
            >
              Copy
            </button>
            <button onClick={() => setMode("idle")}
              className="press rounded-full px-3 py-1.5 font-semibold hover:bg-fill-strong inline-flex items-center justify-center max-sm:min-h-11">
              Done
            </button>
          </span>
        </div>
      )}

      {mode === "deactivate" && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-row bg-danger/8 p-3 text-footnote">
          <span className="flex-1">
            {p.name} will be signed out and can&apos;t sign in until reactivated. Their work and messages stay.
          </span>
          <button onClick={() => run(`/api/manage/people/${p.id}/deactivate`)} disabled={busy}
            className="press rounded-full bg-danger px-3 py-1.5 font-semibold text-on-accent inline-flex items-center justify-center disabled:opacity-60 max-sm:min-h-11">
            {busy ? "Deactivating…" : "Deactivate"}
          </button>
          <button onClick={() => setMode("idle")} disabled={busy}
            className="press rounded-full px-3 py-1.5 font-semibold hover:bg-fill-strong inline-flex items-center justify-center max-sm:min-h-11">
            Cancel
          </button>
        </div>
      )}

      {mode === "confirm-reset" && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-row bg-fill p-3 text-footnote">
          <span className="flex-1">
            Email {p.name} a password reset link at {p.email}? You&apos;ll also get the link to pass on yourself.
          </span>
          <button onClick={resetPassword} disabled={busy}
            className="press rounded-full bg-accent px-3 py-1.5 font-semibold text-on-accent inline-flex items-center justify-center disabled:opacity-60 max-sm:min-h-11">
            {busy ? "Sending…" : "Send reset link"}
          </button>
          <button onClick={() => setMode("idle")} disabled={busy}
            className="press rounded-full px-3 py-1.5 font-semibold hover:bg-fill-strong inline-flex items-center justify-center max-sm:min-h-11">
            Cancel
          </button>
        </div>
      )}

      {mode === "confirm-two-step" && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-row bg-danger/8 p-3 text-footnote">
          <span className="flex-1">
            Turn off two-step sign-in for {p.name}? They&apos;ll sign in with just their password until they set it up again.
          </span>
          <button
            onClick={() => run(`/api/manage/people/${p.id}/reset-two-step`, undefined, "Two-step sign-in is off. They can set it up again from Profile.")}
            disabled={busy}
            className="press rounded-full bg-danger px-3 py-1.5 font-semibold text-on-accent inline-flex items-center justify-center disabled:opacity-60 max-sm:min-h-11">
            {busy ? "Resetting…" : "Reset two-step"}
          </button>
          <button onClick={() => setMode("idle")} disabled={busy}
            className="press rounded-full px-3 py-1.5 font-semibold hover:bg-fill-strong inline-flex items-center justify-center max-sm:min-h-11">
            Cancel
          </button>
        </div>
      )}

      {mode === "remove-role" && removing && (
        <div className="mt-3 flex flex-wrap items-center gap-3 rounded-row bg-danger/8 p-3 text-footnote">
          <span className="flex-1">
            Remove the {roleLabel[removing.role] ?? removing.role} role
            {removing.department ? ` (${removing.department})` : ""} from {p.name}?
          </span>
          <button onClick={() => run(`/api/manage/roles/${removing.id}`, { method: "DELETE" }, "Role removed.")} disabled={busy}
            className="press rounded-full bg-danger px-3 py-1.5 font-semibold text-on-accent inline-flex items-center justify-center disabled:opacity-60 max-sm:min-h-11">
            {busy ? "Removing…" : "Remove role"}
          </button>
          <button onClick={() => { setMode("idle"); setRemoving(null); }} disabled={busy}
            className="press rounded-full px-3 py-1.5 font-semibold hover:bg-fill-strong inline-flex items-center justify-center max-sm:min-h-11">
            Cancel
          </button>
        </div>
      )}

      {mode === "role" && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            run(`/api/manage/people/${p.id}/roles`, {
              method: "POST",
              body: JSON.stringify({ role, department_id: dept ? Number(dept) : null }),
            }, "Role granted.");
          }}
          className="mt-3 flex flex-col gap-3 rounded-row border border-divider p-3"
        >
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1.5 text-footnote font-semibold text-ink-2">
              Role
              <Select value={role} onChange={setRole} label="Role" className={`${field} w-60 border-rim`} options={[
                { value: "department_coordinator", label: "Department coordinator" },
                { value: "moderator", label: "Moderator" },
                { value: "institution_admin", label: "Institution admin" },
              ]} />
            </label>
            {role === "department_coordinator" && (
              <label className="flex flex-col gap-1.5 text-footnote font-semibold text-ink-2">
                Department
                <Select value={dept} onChange={setDept} label="Department" placeholder="Choose a department"
                  className={`${field} w-60 border-rim`}
                  options={(departments.data ?? []).map((d) => ({ value: String(d.id), label: d.name }))} />
              </label>
            )}
            <span className="flex gap-2">
              <button type="submit" disabled={busy || (role === "department_coordinator" && !dept)}
                className="press h-11 rounded-full bg-accent px-5 text-footnote font-semibold text-on-accent disabled:opacity-50">
                {busy ? "Granting…" : "Grant role"}
              </button>
              <button type="button" onClick={() => setMode("idle")}
                className="press h-11 rounded-full px-4 text-footnote font-semibold text-ink-2 hover:bg-fill">
                Cancel
              </button>
            </span>
          </div>
          <p className="text-footnote text-ink-2">
            {role === "moderator"
              ? "Moderators review reported feed posts and comments, and can hide them."
              : role === "department_coordinator"
                ? "Coordinators manage their department's courses and sections, and see its people and report."
                : "Institution admins can manage everything: people, courses, imports, reports and the theme."}
          </p>
        </form>
      )}

      {error && <p role="alert" className="mt-2 text-footnote text-danger-ink">{error}</p>}
      {notice && <p role="status" className="mt-2 text-footnote text-success-ink">{notice}</p>}
    </li>
  );
}

/** Fix someone's details: names, email, student/teacher/staff and their roll numbers. */
function EditPerson({ person: p, onDone }: { person: ManagedPerson; onDone: (message?: string) => void }) {
  const oneNumber = useMe().data?.institution?.roll_numbers === "one";
  const queryClient = useQueryClient();
  const [first, setFirst] = useState(p.first_name);
  const [last, setLast] = useState(p.last_name);
  const [email, setEmail] = useState(p.email);
  const [kind, setKind] = useState<string>(p.kind);
  const [externalId, setExternalId] = useState(p.external_id);
  const [collegeRoll, setCollegeRoll] = useState(p.college_roll ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/manage/people/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({ first_name: first, last_name: last, email, kind, external_id: externalId, college_roll: collegeRoll }),
      });
      await queryClient.invalidateQueries({ queryKey: ["manage"] });
      onDone("Saved.");
    } catch (err) {
      setError(errorDetail(err, "Couldn't save. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const input = `${field} bg-[var(--cv-bg)]`;
  return (
    <form onSubmit={save} className="mt-3 grid grid-cols-1 gap-3 rounded-row bg-fill p-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-footnote font-semibold text-ink-2">
        First name
        <input value={first} onChange={(e) => setFirst(e.target.value)} className={input} required />
      </label>
      <label className="flex flex-col gap-1 text-footnote font-semibold text-ink-2">
        Last name
        <input value={last} onChange={(e) => setLast(e.target.value)} className={input} />
      </label>
      <label className="flex flex-col gap-1 text-footnote font-semibold text-ink-2">
        Email (they sign in with it)
        <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={input} required />
      </label>
      {!oneNumber && (
        <label className="flex flex-col gap-1 text-footnote font-semibold text-ink-2">
          College roll number
          <input value={collegeRoll} onChange={(e) => setCollegeRoll(e.target.value)} className={input}
            inputMode="numeric" placeholder="503" />
        </label>
      )}
      <label className="flex flex-col gap-1 text-footnote font-semibold text-ink-2">
        {oneNumber ? "Roll number" : "University roll number"}
        <input value={externalId} onChange={(e) => setExternalId(e.target.value)} className={input} />
      </label>
      <label className="flex flex-col gap-1 text-footnote font-semibold text-ink-2">
        Type
        <Select value={kind} onChange={setKind} label="Type" className={input} options={[
          { value: "student", label: "Student" },
          { value: "teacher", label: "Teacher" },
          { value: "staff", label: "Staff" },
        ]} />
      </label>
      <span className="flex items-end gap-3">
        <button type="submit" disabled={busy}
          className="press h-11 rounded-full bg-accent px-5 text-body font-semibold text-on-accent disabled:opacity-60">
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={() => onDone()} className="font-semibold">Cancel</button>
      </span>
      {error && <p role="alert" className="text-footnote text-danger-ink sm:col-span-2">{error}</p>}
    </form>
  );
}
