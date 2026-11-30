"use client";

import { useQuery } from "@tanstack/react-query";
import { apiFetch } from "./api";

export interface CollegeAdmin {
  id: number;
  name: string;
  email: string;
  /** Hasn't set a password yet. */
  invited: boolean;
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
