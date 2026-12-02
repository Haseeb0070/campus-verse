"use client";

import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "./api";
import type { CourseColor } from "./types";

export interface Overview {
  students: number;
  teachers: number;
  staff: number;
  invited: number;
  signed_in_week: number;
  active_people: number;
  sections: number;
  departments: number;
  pending_imports: number;
  room_clashes: { room: string; date: string; time: string; classes: string[] }[];
}

export interface ManagedPerson {
  id: number;
  email: string;
  name: string;
  first_name: string;
  last_name: string;
  external_id: string;
  college_roll: string;
  two_step: boolean;
  initials: string;
  kind: "student" | "teacher" | "staff";
  is_active: boolean;
  invited: boolean;
  last_login: string | null;
  sections: number;
  roles: { id: number; role: string; department: string | null }[];
}

export interface ImportRow {
  line: number;
  status: "new" | "update" | "unchanged" | "remove" | "error";
  /** What the row is about (a section, a person) and a short description. */
  label: string;
  detail: string;
  changes: Record<string, [string, string]>;
  message: string;
  clash: string;
  /** Timetable rows: the class it updates or removes. */
  meeting_id?: number | null;
  /** Timetable rows: the sheet of an Excel file with several (blank for CSV). */
  sheet?: string;
  day?: string;
  needs?: string[];
}

/** Something a timetable names that CampusVerse doesn't have yet, and what to do about it. */
export interface MissingItem {
  key: string;
  type: "section" | "course" | "teacher";
  rows: number;
  choice: "create" | "match" | "skip" | "invite";
  match_id: number | null;
  problem: string;
  resolved: boolean;
  /** The choice is a best guess (a teacher whose name fits only one person). */
  guessed: boolean;
  code?: string;
  title?: string;
  department_id?: number | null;
  name?: string;
  email?: string;
  first_name?: string;
  last_name?: string;
  suggest?: number[];
}

export interface PickOption {
  id: number;
  label: string;
  detail: string;
}

export type ImportKind = "timetable" | "people" | "enrollment";

export interface ImportRun {
  id: number;
  kind: ImportKind;
  status: "preview" | "applied" | "discarded";
  file_name: string;
  term: string | null;
  source: string | null;
  held_reason: string;
  created_at: string;
  created_by: string;
  applied_at: string | null;
  summary: {
    rows?: number;
    new?: number;
    update?: number;
    unchanged?: number;
    remove?: number;
    error?: number;
    clash?: number;
    not_in_file?: number;
    subjects_added?: number;
    teachers_assigned?: number;
    missing?: number;
    unresolved?: number;
    to_create?: number;
  };
  result: Record<string, number>;
  rows: ImportRow[] | null;
  not_in_file: string[] | null;
  missing: MissingItem[] | null;
  options: {
    sections: PickOption[];
    courses: PickOption[];
    teachers: PickOption[];
    departments: PickOption[];
  } | null;
}

export interface SyncSource {
  id: number;
  name: string;
  kind: ImportKind;
  url: string;
  has_auth: boolean;
  purpose: string;
  schedule: "manual" | "daily" | "hourly";
  auto_apply: boolean;
  is_active: boolean;
  owner: string;
  owner_id: number;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_error: string;
}

export interface AuditEntry {
  id: number;
  created_at: string;
  action: string;
  actor: string | null;
  target_type: string;
  target_id: string;
  changes: Record<string, unknown>;
}

export const roleLabel: Record<string, string> = {
  institution_admin: "Institution admin",
  department_coordinator: "Coordinator",
  moderator: "Moderator",
};

export function useOverview() {
  return useQuery({ queryKey: ["manage", "overview"], queryFn: () => apiFetch<Overview>("/api/manage/overview") });
}

export function usePeople(q: string, kind: string) {
  const params = new URLSearchParams({ q, kind });
  return useQuery({
    queryKey: ["manage", "people", q, kind],
    queryFn: () => apiFetch<ManagedPerson[]>(`/api/manage/people?${params}`),
    placeholderData: (prev) => prev,
  });
}

export function useDepartments() {
  return useQuery({
    queryKey: ["manage", "departments"],
    queryFn: () => apiFetch<{ id: number; name: string; code: string }[]>("/api/manage/departments"),
    staleTime: 10 * 60_000,
  });
}

export function useImports() {
  return useQuery({ queryKey: ["manage", "imports"], queryFn: () => apiFetch<ImportRun[]>("/api/manage/imports") });
}

export function useImportRun(id: number | null) {
  return useQuery({
    queryKey: ["manage", "imports", id],
    queryFn: () => apiFetch<ImportRun>(`/api/manage/imports/${id}`),
    enabled: id !== null,
  });
}

export function useAudit(action: string) {
  return useQuery({
    queryKey: ["manage", "audit", action],
    queryFn: () => apiFetch<AuditEntry[]>(`/api/manage/audit?action=${encodeURIComponent(action)}`),
  });
}

export function useSyncSources() {
  return useQuery({
    queryKey: ["manage", "sync-sources"],
    queryFn: () => apiFetch<SyncSource[]>("/api/manage/sync-sources"),
  });
}

// Timetable: the regular week, edited by hand ---------------------------------------------------

export interface WeeklyClass {
  id: number;
  section_id: number;
  course_code: string;
  course_title: string;
  section_code: string;
  color: CourseColor;
  cohort: string | null;
  cohort_id?: number | null;
  semester?: number | null;
  department_id?: number | null;
  department?: string | null;
  weekday: number;
  /** "HH:MM:SS", local to the college. */
  starts_at: string;
  ends_at: string;
  room: string | null;
  kind: "lecture" | "lab" | "tutorial";
  mode: "in_person" | "online";
  imported: boolean;
}

export interface WeeklySubject {
  section_id: number;
  course_code: string;
  course_title: string;
  section_code: string;
  cohort: string | null;
  cohort_id?: number | null;
  semester?: number | null;
  department_id?: number | null;
  department?: string | null;
}

export interface WeeklyTimetable {
  term: string;
  classes: WeeklyClass[];
  subjects: WeeklySubject[];
  rooms: string[];
}

export function useWeeklyTimetable() {
  return useQuery({
    queryKey: ["manage", "timetable"],
    queryFn: () => apiFetch<WeeklyTimetable>("/api/manage/timetable"),
  });
}
