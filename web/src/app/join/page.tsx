"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { LogoMark } from "@/components/icons";
import { pinLight } from "@/components/theme-provider";
import { apiFetch, ensureCsrfCookie, errorDetail } from "@/lib/api";

const field =
  "h-12 w-full rounded-control border border-transparent bg-fill px-4 text-body outline-none focus:border-accent";
const label = "flex flex-col gap-1.5 text-footnote font-semibold text-ink-2";

type Form = {
  college_name: string; city: string; email_domain: string; students: string; contact_name: string;
  contact_role: string; contact_email: string; contact_phone: string; message: string; website: string;
};

const EMPTY: Form = { college_name: "", city: "", email_domain: "", students: "", contact_name: "",
  contact_role: "", contact_email: "", contact_phone: "", message: "", website: "" };

/**
 * "Bring CampusVerse to your college": anyone can ask. The request goes to whoever runs
 * CampusVerse, who sets the college up and invites the person who asked as its first admin.
 */
export default function JoinPage() {
  const [f, setF] = useState<Form>(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  // Public pages are always light, like the landing page.
  useEffect(() => pinLight(), []);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setF((x) => ({ ...x, [k]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.college_name.trim()) return setError("Enter your college's name.");
    if (!f.contact_name.trim()) return setError("Enter your name.");
    if (!/^\S+@\S+\.\S+$/.test(f.contact_email.trim())) return setError("Enter an email address we can reply to.");
    const students = f.students.trim() ? Number(f.students.replace(/[^\d]/g, "")) : null;
    setBusy(true);
    setError(null);
    await ensureCsrfCookie();
    try {
      await apiFetch("/api/platform/requests", {
        method: "POST",
        body: JSON.stringify({ ...f, students: students || null }),
      });
      setSent(true);
    } catch (err) {
      setError(errorDetail(err, "Couldn't send your request. Try again."));
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-[560px]">
        <div className="mb-6 flex flex-col items-center gap-3 text-center">
          <Link href="/" aria-label="CampusVerse home"><LogoMark className="size-12 rounded-[14px]" /></Link>
          <h1 className="text-title-1 font-bold">Bring CampusVerse to your college</h1>
          <p className="max-w-md text-body text-ink-2">
            Timetables, notices, class chat, coursework and attendance, with your college&apos;s own people and
            colours. Tell us about your college and we&apos;ll set it up.
          </p>
        </div>

        {sent ? (
          <div className="glass rounded-card p-6 text-center">
            <p className="text-headline font-semibold">Thanks, your request is in</p>
            <p className="mt-1 text-body text-ink-2">
              We&apos;ve emailed {f.contact_email.trim()} to confirm. Once your college is set up, you&apos;ll get an
              email with a link to set your password as its admin.
            </p>
            <Link href="/" className="press mt-4 inline-flex h-11 items-center rounded-full bg-fill-strong px-5 text-body font-semibold">
              Back to CampusVerse
            </Link>
          </div>
        ) : (
          <form onSubmit={submit} noValidate className="glass flex flex-col gap-4 rounded-card p-6">
            <p className="text-headline font-semibold">Your college</p>
            <label className={label}>
              College name
              <input value={f.college_name} onChange={set("college_name")} className={field} maxLength={200} autoComplete="organization" />
            </label>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className={label}>
                City
                <input value={f.city} onChange={set("city")} className={field} maxLength={100} />
              </label>
              <label className={label}>
                Roughly how many students
                <input value={f.students} onChange={set("students")} className={field} inputMode="numeric" placeholder="800" />
              </label>
            </div>
            <label className={label}>
              College email domain (if it has one)
              <input value={f.email_domain} onChange={set("email_domain")} className={field} placeholder="college.edu.pk" />
              <span className="font-normal text-ink-3">Optional. Students and teachers can use personal emails too.</span>
            </label>

            <p className="mt-2 text-headline font-semibold">You</p>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className={label}>
                Your name
                <input value={f.contact_name} onChange={set("contact_name")} className={field} maxLength={120} autoComplete="name" />
              </label>
              <label className={label}>
                Your role
                <input value={f.contact_role} onChange={set("contact_role")} className={field} maxLength={120} placeholder="Principal, IT office, teacher" />
              </label>
              <label className={label}>
                Email
                <input type="email" value={f.contact_email} onChange={set("contact_email")} className={field} autoComplete="email" />
              </label>
              <label className={label}>
                Phone (optional)
                <input type="tel" value={f.contact_phone} onChange={set("contact_phone")} className={field} maxLength={32} autoComplete="tel" />
              </label>
            </div>
            <label className={label}>
              Anything we should know (optional)
              <textarea value={f.message} onChange={set("message")} maxLength={1000} rows={4}
                className="w-full rounded-control border border-transparent bg-fill px-4 py-3 text-body outline-none focus:border-accent" />
            </label>
            {/* Left empty by people; filled by bots. */}
            <input value={f.website} onChange={set("website")} tabIndex={-1} autoComplete="off" aria-hidden="true"
              className="absolute -left-[9999px] h-0 w-0 opacity-0" />
            {error && <p role="alert" className="text-footnote text-danger-ink">{error}</p>}
            <button type="submit" disabled={busy}
              className="press mt-1 h-12 rounded-full bg-accent text-body font-semibold text-on-accent disabled:opacity-60">
              {busy ? "Sending…" : "Send request"}
            </button>
            <p className="text-caption text-ink-3">
              We only use these details to reply about your request.
            </p>
          </form>
        )}
      </div>
    </main>
  );
}
