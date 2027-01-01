"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChevronLeftIcon } from "@/components/icons";
import { apiFetch, errorDetail } from "@/lib/api";
import { fileSize } from "@/lib/format";
import { kindLabels, useShareOptions } from "@/lib/resources";
import type { Resource, ResourceKind } from "@/lib/resources";
import { Select } from "@/components/select";
import { PageTitle } from "@/components/page-title";
import { LeaveGuard } from "@/components/leave-guard";
import { EmptyState } from "@/components/empty-state";

export default function ShareResourcePage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const options = useShareOptions();
  const courses = options.data?.courses ?? [];
  const [courseId, setCourseId] = useState("");
  const [picked, setPicked] = useState<string[] | null>(null); // null: every section, by default
  const [kind, setKind] = useState<ResourceKind>("slides");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [source, setSource] = useState<"file" | "link">("file");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Asks before leaving once something's been filled in; quiet again after sharing.
  const [saved, setSaved] = useState(false);
  const dirty = !saved && Boolean(title.trim() || description.trim() || url.trim() || file);

  const course =
    courses.find((c) => String(c.offering_id) === courseId) ??
    (courses.length === 1 ? courses[0] : undefined);
  const allKeys = course ? course.sections.map((s) => s.key) : [];
  const wholeKey = course ? `offering:${course.offering_id}` : "";
  const targets = picked ?? allKeys;

  function toggle(key: string) {
    // The whole course stands in for every section (including ones added later).
    if (key === wholeKey) setPicked(targets.includes(wholeKey) ? allKeys : [wholeKey]);
    else setPicked(targets.includes(key) ? targets.filter((k) => k !== key) : [...targets, key]);
  }

  async function share() {
    const e: Record<string, string> = {};
    const max = options.data?.max_mb ?? 20;
    if (!course) e.course = "Choose a course.";
    if (course && targets.length === 0) e.targets = "Choose at least one subject.";
    if (!title.trim()) e.title = "Give the resource a title.";
    if (source === "file" && !file) e.file = "Choose a file.";
    if (source === "file" && file && file.size > max * 1024 * 1024)
      e.file = `Files can be up to ${max} MB.`;
    if (source === "link" && !/^https?:\/\/\S+\.\S+/.test(url.trim()))
      e.url = "Paste the full address, starting with https://.";
    setErrors(e);
    setFormError(null);
    if (Object.keys(e).length || !course) return;

    const form = new FormData();
    form.append("offering_id", String(course.offering_id));
    form.append("title", title);
    form.append("kind", kind);
    form.append("description", description);
    targets.forEach((t) => form.append("targets", t));
    if (source === "file" && file) form.append("file", file);
    else form.append("url", url.trim());

    setBusy(true);
    setSaved(true);
    try {
      const created = await apiFetch<Resource>("/api/resources", { method: "POST", body: form });
      await queryClient.invalidateQueries({ queryKey: ["resources"] });
      router.push(`/resources/${created.id}`);
    } catch (err) {
      setFormError(errorDetail(err, "Couldn't share it. Try again."));
      setBusy(false);
      setSaved(false);
    }
  }

  const field =
    "h-11 w-full rounded-control border border-transparent bg-fill px-3 text-body outline-none focus:border-accent";
  const label = "flex flex-col gap-1.5 text-footnote font-semibold text-ink-2";
  const err = (k: string) =>
    errors[k] && <span className="text-footnote font-normal text-danger-ink">{errors[k]}</span>;
  const segment = (on: boolean) =>
    `h-9 flex-1 rounded-[9px] px-2 text-footnote font-semibold ${on ? "bg-[var(--cv-bg)] shadow-sm" : "text-ink-2"}`;

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <LeaveGuard when={dirty} what="this resource" />
      <header>
        <Link href="/resources" className="inline-flex items-center gap-1 text-footnote font-semibold text-accent-ink">
          <ChevronLeftIcon className="size-4" /> Resources
        </Link>
        <PageTitle className="mt-1 text-large-title font-bold" text="Share a resource" />
      </header>

      {options.isSuccess && courses.length === 0 ? (
        <EmptyState title="No courses to share with">
          You can share material with subjects you teach.
        </EmptyState>
      ) : (
        <form
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            share();
          }}
          className="glass flex flex-col gap-5 rounded-card p-6"
        >
          {formError && (
            <p role="alert" className="rounded-row bg-danger/10 px-4 py-3 text-footnote font-medium text-danger-ink">
              {formError}
            </p>
          )}

          <label className={label}>
            Course
            <Select
              value={course ? String(course.offering_id) : ""}
              onChange={(v) => {
                setCourseId(v);
                setPicked(null);
              }}
              label="Course"
              placeholder="Choose a course"
              className={field}
              options={courses.map((c) => ({
                value: String(c.offering_id), label: `${c.course_code} · ${c.course_title}`, detail: c.term,
              }))}
            />
            {err("course")}
          </label>

          {course && (
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1.5 text-footnote font-semibold text-ink-2">Who can see it</legend>
              <div className="flex flex-wrap gap-2">
                {course.whole_course && (() => {
                  const on = targets.includes(wholeKey);
                  return (
                    <button type="button" aria-pressed={on} onClick={() => toggle(wholeKey)}
                      className={`press h-9 rounded-full px-3.5 text-footnote font-semibold max-sm:min-h-11 ${
                        on ? "bg-accent text-on-accent" : "bg-fill-strong hover:bg-fill"}`}>
                      {on && <span aria-hidden="true">✓ </span>}
                      Every {course.course_code} section
                    </button>
                  );
                })()}
                {course.sections.map((s) => {
                  const whole = targets.includes(wholeKey);
                  const on = whole || targets.includes(s.key);
                  return (
                    <button key={s.key} type="button" aria-pressed={on} disabled={whole} onClick={() => toggle(s.key)}
                      className={`press h-9 rounded-full px-3.5 text-footnote font-semibold disabled:opacity-60 max-sm:min-h-11 ${
                        on ? "bg-accent text-on-accent" : "bg-fill-strong hover:bg-fill"}`}>
                      {on && <span aria-hidden="true">✓ </span>}
                      {s.code}
                      <span className={on ? "ml-1.5 opacity-80" : "ml-1.5 text-ink-3"}>
                        {s.reach} {s.reach === 1 ? "person" : "people"}
                      </span>
                    </button>
                  );
                })}
              </div>
              {err("targets")}
            </fieldset>
          )}

          <fieldset>
            <legend className="mb-1.5 text-footnote font-semibold text-ink-2">Type</legend>
            <div role="radiogroup" className="flex flex-wrap rounded-control bg-fill p-1">
              {(Object.keys(kindLabels) as ResourceKind[]).map((k) => (
                <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
                  className={segment(kind === k)}>
                  {kindLabels[k]}
                </button>
              ))}
            </div>
          </fieldset>

          <label className={label}>
            Title
            <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)}
              placeholder="Week 5: Binary search trees" className={`${field} font-semibold`} />
            {err("title")}
          </label>

          <label className={label}>
            Description (optional)
            <textarea value={description} rows={3} maxLength={2000} onChange={(e) => setDescription(e.target.value)}
              placeholder="What it covers, or what to read before class."
              className={`${field} h-auto resize-y py-3`} />
          </label>

          <fieldset className="flex flex-col gap-3">
            <legend className="mb-1.5 text-footnote font-semibold text-ink-2">Share</legend>
            <div role="radiogroup" className="flex rounded-control bg-fill p-1 sm:w-1/2">
              <button type="button" role="radio" aria-checked={source === "file"} onClick={() => setSource("file")}
                className={segment(source === "file")}>
                A file
              </button>
              <button type="button" role="radio" aria-checked={source === "link"} onClick={() => setSource("link")}
                className={segment(source === "link")}>
                A link
              </button>
            </div>
            {source === "file" ? (
              <label className={label}>
                <span className="sr-only">File</span>
                <input type="file" accept={options.data?.accept}
                  onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                  className="text-body file:mr-3 file:h-10 file:rounded-full file:border-0 file:bg-fill-strong file:px-4 file:font-semibold" />
                <span className="font-normal text-ink-2">
                  {file
                    ? `${file.name} (${fileSize(file.size)})`
                    : `PDF, slides, documents, images or code, up to ${options.data?.max_mb ?? 20} MB.`}
                </span>
                {err("file")}
              </label>
            ) : (
              <label className={label}>
                <span className="sr-only">Link</span>
                <input type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://" className={field} />
                {err("url")}
              </label>
            )}
          </fieldset>

          <div className="flex justify-end border-t border-divider pt-4">
            <button type="submit" disabled={busy || options.isPending}
              className="press h-11 rounded-full bg-accent px-6 text-body font-semibold text-on-accent disabled:opacity-60">
              {busy ? "Sharing…" : "Share"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
