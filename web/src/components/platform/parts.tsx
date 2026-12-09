"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ChipGroup } from "@/components/chip-group";
import { apiFetch, errorDetail } from "@/lib/api";

/* The small pieces every platform page shares: buttons, fields, cards and the way a form saves. */

export const field =
  "h-11 w-full rounded-control border border-transparent bg-fill px-3 text-body outline-none focus:border-accent";
export const label = "flex flex-col gap-1.5 text-footnote font-semibold text-ink-2";

const base = "press inline-flex h-10 items-center justify-center rounded-control px-4 text-footnote font-semibold disabled:opacity-60 max-sm:h-11";
export const button = {
  primary: `${base} bg-accent text-on-accent`,
  quiet: `${base} bg-fill-strong text-ink`,
  danger: `${base} bg-danger text-white`,
};

export function useZones() {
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

export const domainsOf = (text: string) => text.split(/[\s,;]+/).map((d) => d.trim()).filter(Boolean);

export function bytes(n: number) {
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** How the campus numbers its students; its admin can change it later from Sections & subjects. */
export function RollChoice({ value, onChange }: { value: "one" | "two"; onChange: (v: "one" | "two") => void }) {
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

/** The page's heading, with what the page is for and its main button. */
export function PageHead({ title, about, back, children }: {
  title: React.ReactNode; about?: React.ReactNode; back?: { href: string; label: string }; children?: React.ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        {back && (
          <Link href={back.href} className="mb-1 inline-block text-footnote font-semibold text-accent-ink hover:underline">
            ← {back.label}
          </Link>
        )}
        <h1 className="text-title-1 font-bold">{title}</h1>
        {about && <p className="mt-1 max-w-2xl text-body text-ink-2">{about}</p>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

/** A titled card: one part of a page. */
export function Card({ title, about, action, children, id }: {
  title: string; about?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; id?: string;
}) {
  return (
    <section id={id} aria-label={title} className="glass flex flex-col gap-4 rounded-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-headline font-semibold">{title}</h2>
          {about && <p className="mt-0.5 max-w-2xl text-footnote text-ink-2">{about}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function StatusPill({ active }: { active: boolean }) {
  return (
    <span className={`rounded-full px-2 py-0.5 text-caption font-semibold ${active ? "bg-success/15 text-success-ink" : "bg-warning/18 text-warning-ink"}`}>
      {active ? "Active" : "Deactivated"}
    </span>
  );
}

/** What just happened ("PSC is deactivated."), said once at the top of the page. */
export function Said({ message, onClose }: { message: string | null; onClose: () => void }) {
  if (!message) return null;
  return (
    <p role="status" className="glass flex items-start justify-between gap-3 rounded-row px-4 py-3 text-footnote text-success-ink">
      <span>{message}</span>
      <button type="button" onClick={onClose} className="shrink-0 font-semibold text-ink-2 hover:text-ink">Dismiss</button>
    </p>
  );
}

export function Loading({ what }: { what: string }) {
  return <p className="text-body text-ink-2" aria-busy="true">Loading {what}…</p>;
}

export function Failed({ error, fallback }: { error: unknown; fallback: string }) {
  return <p role="alert" className="glass rounded-card p-5 text-body text-danger-ink">{errorDetail(error, fallback)}</p>;
}

/** Sends one change to the platform API, then reloads what the platform pages show. */
export function useCall(onDone: (message?: string) => void) {
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function call(path: string, method: string, body: unknown, done: string, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(path, { method, body: JSON.stringify(body) });
      await queryClient.invalidateQueries({ queryKey: ["platform"] });
      setBusy(false);
      onDone(done);
    } catch (err) {
      setError(errorDetail(err, fallback));
      setBusy(false);
    }
  }
  return { busy, error, setError, call };
}

/** A small form inside a card: its fields, an error line, Cancel and the action. */
export function FormShell({ title, children, error, busy, action, onCancel, onSubmit, danger }: {
  title: string; children: React.ReactNode; error: string | null; busy: boolean; action: string;
  onCancel?: () => void; onSubmit: () => void; danger?: boolean;
}) {
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSubmit(); }} noValidate aria-label={title}
      className="arrive flex flex-col gap-3 border-t border-divider pt-4">
      {children}
      {error && <p role="alert" className="text-footnote text-danger-ink">{error}</p>}
      <div className="flex justify-end gap-2">
        {onCancel && <button type="button" onClick={onCancel} className={button.quiet}>Cancel</button>}
        <button type="submit" disabled={busy} className={danger ? button.danger : button.primary}>
          {busy ? "Saving…" : action}
        </button>
      </div>
    </form>
  );
}
