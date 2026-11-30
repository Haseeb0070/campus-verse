"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Select, type SelectOption } from "@/components/select";
import { apiFetch, errorDetail } from "@/lib/api";
import type { ImportRun, MissingItem, PickOption } from "@/lib/manage";

const field =
  "h-10 w-full rounded-control border border-transparent bg-[var(--cv-bg)] px-3 text-footnote outline-none focus:border-accent";

/** The columns of the timetable file, as the template and the backend describe them. */
const COLUMNS: { name: string; needed: boolean; example: string; about: string }[] = [
  { name: "Section", needed: true, example: "BBA-1A", about: "The section (class) code. New sections can be created in the preview." },
  { name: "Course code", needed: true, example: "GENG-101", about: "Spacing and dashes don't matter: BBA 203 is BBA-203. New courses can be created in the preview." },
  { name: "Course title", needed: false, example: "Functional English", about: "Only used when the course is new." },
  { name: "Day", needed: true, example: "Mon-Wed", about: "Mon, Monday, a range (Mon-Wed), a list (Mon, Thu) or 1-7 where 1 is Monday." },
  { name: "Start", needed: true, example: "8:30", about: "8:30, 13:45 or 1:45 PM. 1:00 to 6:59 without AM/PM is read as afternoon." },
  { name: "End", needed: true, example: "9:30", about: "Or use one Time column instead of Start and End: 8:30-9:30." },
  { name: "Room", needed: false, example: "B-21", about: "New rooms are added. Online for an online class. Blank if not decided." },
  { name: "Teacher", needed: false, example: "Saima Turab", about: "Email, college ID or name. Several: separate with / or ;." },
  { name: "Type", needed: false, example: "Lecture", about: "Lecture, Lab or Tutorial. Blank is Lecture." },
];

export function TimetableFormatGuide() {
  return (
    <details className="group rounded-row bg-fill px-4 py-3">
      <summary className="cursor-pointer text-footnote font-semibold">How to fill the timetable file</summary>
      <div className="mt-3 flex flex-col gap-3 text-footnote">
        <p className="text-ink-2">
          One row per class. A class on several days can be one row (Mon-Wed). Column names can vary
          (Class, Subject code, Venue, Instructor work too), a title row above the header is fine, and
          every sheet with these columns is read, so one sheet per semester works.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left">
            <thead className="text-caption text-ink-2">
              <tr>
                {["Column", "Needed", "Example", "What to write"].map((h) => (
                  <th key={h} scope="col" className="px-2 py-1.5 font-semibold">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {COLUMNS.map((c) => (
                <tr key={c.name} className="border-t border-divider align-top">
                  <td className="px-2 py-2 font-semibold">{c.name}</td>
                  <td className="px-2 py-2 text-ink-2">{c.needed ? "Yes" : "Optional"}</td>
                  <td className="px-2 py-2 font-mono text-caption">{c.example}</td>
                  <td className="px-2 py-2 text-ink-2">{c.about}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="text-ink-2">
          Sections, courses or teachers that aren&apos;t in CampusVerse yet don&apos;t stop the import: the
          preview lists them so you can create them, use an existing one, or skip them.
        </p>
      </div>
    </details>
  );
}

type Draft = Pick<MissingItem, "choice" | "match_id" | "department_id" | "title" | "email" | "first_name" | "last_name">;

const TYPE_LABEL: Record<MissingItem["type"], string> = { section: "Sections", course: "Courses", teacher: "Teachers" };

function choicesFor(item: MissingItem): SelectOption[] {
  if (item.type === "teacher") {
    return [
      { value: "match", label: "Use an existing teacher" },
      { value: "invite", label: "Invite as a new teacher" },
      { value: "skip", label: "Leave out" },
    ];
  }
  const noun = item.type === "section" ? "section" : "course";
  return [
    { value: "create", label: `Create ${noun}` },
    { value: "match", label: `Use an existing ${noun}` },
    { value: "skip", label: "Skip its classes" },
  ];
}

function toOptions(list: PickOption[], first: number[] = []): SelectOption[] {
  const top = new Set(first);
  const sorted = [...list.filter((o) => top.has(o.id)), ...list.filter((o) => !top.has(o.id))];
  return sorted.map((o) => ({
    value: String(o.id),
    label: o.label,
    detail: top.has(o.id) ? `Suggested${o.detail ? ` · ${o.detail}` : ""}` : o.detail || undefined,
  }));
}

function draftOf(item: MissingItem): Draft {
  return {
    choice: item.choice, match_id: item.match_id, department_id: item.department_id ?? null,
    title: item.title ?? "", email: item.email ?? "", first_name: item.first_name ?? "", last_name: item.last_name ?? "",
  };
}

/** The sections, courses and teachers a timetable names that CampusVerse doesn't have, each with a
    choice. Choices are saved to the import and the preview is rebuilt; nothing is created until
    the import is applied. */
export function MissingPanel({ run }: { run: ImportRun }) {
  const queryClient = useQueryClient();
  const items = useMemo(() => run.missing ?? [], [run.missing]);
  const options = run.options;
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const editable = run.status === "preview";

  useEffect(() => {
    setDrafts(Object.fromEntries(items.map((i) => [i.key, draftOf(i)])));
  }, [items]);

  const dirty = items.some((i) => JSON.stringify(drafts[i.key]) !== JSON.stringify(draftOf(i)));
  const s = run.summary;

  function set(key: string, patch: Partial<Draft>) {
    setDrafts((d) => ({ ...d, [key]: { ...d[key], ...patch } }));
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/manage/imports/${run.id}/resolve`, { method: "POST", body: JSON.stringify({ choices: drafts }) });
      await queryClient.invalidateQueries({ queryKey: ["manage", "imports"] });
    } catch (err) {
      setError(errorDetail(err, "Couldn't save those choices."));
    } finally {
      setBusy(false);
    }
  }

  const also = [
    s.subjects_added ? `${s.subjects_added} ${s.subjects_added === 1 ? "subject" : "subjects"}` : "",
    s.teachers_assigned ? `${s.teachers_assigned} teacher ${s.teachers_assigned === 1 ? "assignment" : "assignments"}` : "",
  ].filter(Boolean);

  if (!items.length && !also.length) return null;

  return (
    <section aria-labelledby="missing-h" className="glass flex flex-col gap-4 rounded-card p-5">
      <div>
        <h3 id="missing-h" className="text-headline font-semibold">Missing from CampusVerse</h3>
        <p className="text-footnote text-ink-2">
          {items.length
            ? "The file names these, but CampusVerse doesn't have them yet. Nothing is created until you apply the import."
            : "Everything the file names is already in CampusVerse."}
          {also.length > 0 && ` Applying also adds ${also.join(" and ")}.`}
        </p>
      </div>

      {(["section", "course", "teacher"] as const).map((type) => {
        const group = items.filter((i) => i.type === type);
        if (!group.length) return null;
        return (
          <div key={type} className="flex flex-col gap-2">
            <h4 className="px-1 text-caption font-semibold uppercase tracking-wide text-ink-2">{TYPE_LABEL[type]} · {group.length}</h4>
            <ul className="flex flex-col gap-2">
              {group.map((item) => {
                const d = drafts[item.key] ?? draftOf(item);
                const name = item.type === "teacher" ? item.name : item.code;
                const pool = type === "section" ? options?.sections : type === "course" ? options?.courses : options?.teachers;
                return (
                  <li key={item.key} className={`flex flex-col gap-2 rounded-row p-3 ${item.problem ? "bg-warning/12" : "bg-fill"}`}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                      <span className="min-w-0 flex-1">
                        <span className="block text-body font-semibold">
                          {name}
                          {item.guessed && (
                            <span className="ml-2 rounded-full bg-accent/12 px-2 py-px text-caption font-semibold text-accent-ink">Best guess</span>
                          )}
                        </span>
                        <span className="block text-caption text-ink-2">
                          In {item.rows} {item.rows === 1 ? "row" : "rows"}
                          {item.type === "course" && item.title && item.title !== item.code ? ` · ${item.title}` : ""}
                        </span>
                      </span>
                      <span className="w-full sm:w-60">
                        <Select value={d.choice} onChange={(v) => set(item.key, { choice: v as Draft["choice"] })}
                          options={choicesFor(item)} label={`What to do with ${name}`} disabled={!editable} className={field} />
                      </span>
                    </div>

                    {d.choice === "match" && (
                      <label className="flex flex-col gap-1 text-caption font-semibold text-ink-2">
                        {type === "teacher" ? "Teacher" : type === "section" ? "Section" : "Course"}
                        <Select value={d.match_id ? String(d.match_id) : ""} onChange={(v) => set(item.key, { match_id: Number(v) })}
                          options={toOptions(pool ?? [], item.suggest)} label={`Existing ${type} for ${name}`}
                          placeholder={`Choose a ${type}…`} disabled={!editable} className={field} />
                      </label>
                    )}
                    {type === "course" && d.choice === "create" && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="flex flex-col gap-1 text-caption font-semibold text-ink-2">
                          Department
                          <Select value={d.department_id ? String(d.department_id) : ""}
                            onChange={(v) => set(item.key, { department_id: Number(v) })}
                            options={toOptions(options?.departments ?? [])} label={`Department for ${name}`}
                            placeholder="Choose a department…" disabled={!editable} className={field} />
                        </label>
                        <label className="flex flex-col gap-1 text-caption font-semibold text-ink-2">
                          Course title
                          <input value={d.title ?? ""} maxLength={200} disabled={!editable}
                            onChange={(e) => set(item.key, { title: e.target.value })} className={field} />
                        </label>
                      </div>
                    )}
                    {type === "teacher" && d.choice === "invite" && (
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        {(["email", "first_name", "last_name"] as const).map((f) => (
                          <label key={f} className="flex flex-col gap-1 text-caption font-semibold text-ink-2">
                            {f === "email" ? "Email" : f === "first_name" ? "First name" : "Last name"}
                            <input type={f === "email" ? "email" : "text"} value={d[f] ?? ""} disabled={!editable}
                              onChange={(e) => set(item.key, { [f]: e.target.value })} className={field} />
                          </label>
                        ))}
                      </div>
                    )}
                    {item.problem && !dirty && <p className="text-caption font-medium text-warning-ink">{item.problem}</p>}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}

      {items.length > 0 && editable && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {error && <p role="alert" className="mr-auto text-footnote text-danger-ink">{error}</p>}
          {dirty && <span className="text-footnote text-ink-2">Save to update the preview.</span>}
          <button onClick={save} disabled={busy || !dirty}
            className="press h-10 rounded-full bg-accent px-4 text-footnote font-semibold text-on-accent disabled:opacity-50 max-sm:h-11">
            {busy ? "Saving…" : "Save choices"}
          </button>
        </div>
      )}
    </section>
  );
}
