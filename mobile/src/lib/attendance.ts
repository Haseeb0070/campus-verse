import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "./api";

/* The term summary for one subject (web/src/lib/attendance.ts). The register itself is in teaching.ts. */

export interface Summary {
  sessions: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  rate: number | null;
}

export interface Report {
  students: { student_id: number; name: string; initials: string; summary: Summary }[];
  sessions: { id: number; date: string; meeting_id: number | null; time: string | null; taken_by: string }[];
}

export function useReport(sectionId: number | null, enabled: boolean) {
  return useQuery({
    queryKey: ["attendance", "report", sectionId],
    queryFn: () => apiFetch<Report>(`/api/attendance/sections/${sectionId}/report`),
    enabled: enabled && sectionId !== null,
  });
}

/** "2026-11-26" for a Date's own calendar day. */
export function isoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** A plain date as a Date at noon, for the date field. */
export function dayToDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

/** What quick marking needs of a register row. */
export interface Rollable {
  student_id: number;
  name: string;
  college_roll: string;
  university_roll: string;
}

export interface QuickMatch {
  ids: number[];
  notFound: string[];
  /** A name that fits more than one student: type more of it, or use the roll number. */
  ambiguous: string[];
}

/**
 * A student's short roll number: the class roll, or else the number at the end of their roll
 * number (45 for BSCS-F23-045), which is what people say aloud in class.
 */
export function shortRoll(m: { college_roll: string; university_roll: string }): number | null {
  if (m.college_roll && /^\d+$/.test(m.college_roll)) return Number(m.college_roll);
  if (m.college_roll) return null;
  const end = m.university_roll.match(/(\d+)\D*$/);
  return end ? Number(end[1]) : null;
}

/** The roll numbers under a name: "Roll 503 · Uni 126143", or "Roll BSCS-F23-045" with one number. */
export function rollLine(m: { college_roll: string; university_roll: string }, oneNumber: boolean): string {
  if (oneNumber || !m.college_roll) {
    if (!m.university_roll) return "";
    return oneNumber ? `Roll ${m.university_roll}` : `Uni ${m.university_roll}`;
  }
  return [`Roll ${m.college_roll}`, m.university_roll && `Uni ${m.university_roll}`].filter(Boolean).join(" · ");
}

/**
 * Finds students from what someone typed: roll numbers (whole, or just the short number) or names,
 * separated by commas, spaces or new lines ("3 7 12", "126201, 126215", "BSCS-F23-045", "Ali Raza").
 * A number is tried as a class roll, then as a whole roll number, then as the end of one; a range
 * ("3-12") takes everyone whose short roll falls in it. Anything else is a whole roll number or a
 * name (or part of one), and must fit exactly one student.
 */
export function matchStudents(text: string, marks: Rollable[]): QuickMatch {
  const ids = new Set<number>();
  const notFound: string[] = [];
  const ambiguous: string[] = [];
  const pieces = text.split(/[,;\n]+/).map((p) => p.trim()).filter(Boolean);
  for (const piece of pieces) {
    const tokens = /^[\d\s-]+$/.test(piece) ? piece.split(/\s+/).filter(Boolean) : [piece];
    for (const token of tokens) {
      if (/^\d+$/.test(token)) {
        const n = Number(token);
        const exact =
          marks.find((m) => m.college_roll && /^\d+$/.test(m.college_roll) && Number(m.college_roll) === n) ??
          marks.find((m) => m.university_roll === token);
        if (exact) {
          ids.add(exact.student_id);
          continue;
        }
        const ends = marks.filter((m) => !m.college_roll && shortRoll(m) === n);
        if (ends.length === 1) ids.add(ends[0].student_id);
        else if (ends.length > 1) ambiguous.push(token);
        else notFound.push(token);
        continue;
      }
      const range = token.match(/^(\d+)\s*-\s*(\d+)$/);
      if (range) {
        const [a, b] = [Number(range[1]), Number(range[2])].sort((x, y) => x - y);
        for (const m of marks) {
          const roll = shortRoll(m);
          if (roll !== null && roll >= a && roll <= b) ids.add(m.student_id);
        }
        continue;
      }
      const whole = marks.find((m) => m.university_roll && m.university_roll.toLowerCase() === token.toLowerCase());
      if (whole) {
        ids.add(whole.student_id);
        continue;
      }
      const want = token.toLowerCase().replace(/\s+/g, " ");
      const exact = marks.filter((m) => m.name.toLowerCase() === want);
      const hits = exact.length ? exact : marks.filter((m) => m.name.toLowerCase().includes(want));
      if (hits.length === 1) ids.add(hits[0].student_id);
      else if (hits.length > 1) ambiguous.push(token);
      else notFound.push(token);
    }
  }
  return { ids: [...ids], notFound, ambiguous };
}
