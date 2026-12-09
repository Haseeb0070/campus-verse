"use client";

import { useQueries, useQuery } from "@tanstack/react-query";
import { apiFetch } from "./api";

export interface CollegeAdmin {
  id: number;
  name: string;
  email: string;
  /** Hasn't set a password yet. */
  invited: boolean;
  active?: boolean;
  last_login: string | null;
}

export interface College {
  id: number;
  name: string;
  short_name: string;
  slug: string;
  timezone: string;
  email_domains: string[];
  active: boolean;
  paused_reason: string;
  paused_at: string | null;
  created_at: string;
  students: number;
  teachers: number;
  people: number;
  last_seen: string | null;
  admins: CollegeAdmin[];
  /** The platform owner's own college (can't be paused). */
  yours: boolean;
  /** At most this many active students (a plan); null: no limit. */
  student_limit: number | null;
  /** "two": a university roll and a class roll (affiliated college); "one": a single roll number. */
  roll_numbers: "one" | "two";
}

export interface CollegeUsage {
  students: number;
  teachers: number;
  staff: number;
  student_limit: number | null;
  signed_in_7_days: number;
  signed_in_30_days: number;
  never_signed_in: number;
  messages_30_days: number;
  notices_30_days: number;
  posts_30_days: number;
  submissions_30_days: number;
  attendance_30_days: number;
  files: number;
  storage_bytes: number;
}

export function useCollegeUsage(id: number, enabled: boolean) {
  return useQuery({
    queryKey: ["platform", "usage", id],
    queryFn: () => apiFetch<CollegeUsage>(`/api/platform/colleges/${id}/usage`),
    enabled,
  });
}

/** Every campus's usage at once, in the order of `ids` (the Usage & limits page). */
export function useAllUsage(ids: number[]) {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: ["platform", "usage", id],
      queryFn: () => apiFetch<CollegeUsage>(`/api/platform/colleges/${id}/usage`),
    })),
  });
}

export function usePlatform(enabled = true) {
  return useQuery({
    queryKey: ["platform"],
    queryFn: () => apiFetch<{ colleges: College[] }>("/api/platform"),
    enabled,
  });
}

export interface CollegeRequest {
  id: number;
  college_name: string;
  city: string;
  email_domain: string;
  students: number | null;
  contact_name: string;
  contact_email: string;
  contact_role: string;
  contact_phone: string;
  message: string;
  status: "waiting" | "approved" | "declined";
  created_at: string;
  decided_at: string | null;
  decided_by: string | null;
  decline_reason: string;
  college_id: number | null;
}

export function useCollegeRequests(enabled = true) {
  return useQuery({
    queryKey: ["platform", "requests"],
    queryFn: () => apiFetch<CollegeRequest[]>("/api/platform/requests"),
    enabled,
  });
}
