import type { CourseColor } from "./types";

/** Literal class names so Tailwind can see them. */
export const courseBg: Record<CourseColor, string> = {
  lagoon: "bg-course-lagoon",
  tangerine: "bg-course-tangerine",
  orchid: "bg-course-orchid",
  rose: "bg-course-rose",
  sky: "bg-course-sky",
  lime: "bg-course-lime",
  gold: "bg-course-gold",
  slate: "bg-course-slate",
};

export function formatTime(iso: string, timeZone?: string) {
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(iso));
}

export function formatDay(isoDate: string, options: Intl.DateTimeFormatOptions = {}) {
  // Plain dates ("2026-11-05") are calendar days, not instants: read them as UTC noon.
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
    ...options,
  }).format(new Date(`${isoDate}T12:00:00Z`));
}

export function relativeTime(iso: string, now = Date.now()) {
  const minutes = Math.round((new Date(iso).getTime() - now) / 60_000);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return rtf.format(hours, "hour");
  const days = Math.round(hours / 24);
  if (Math.abs(days) < 7) return rtf.format(days, "day");
  // Further away, a date reads better than "43 days ago": "19 Nov", or "19 Nov 2025" in another year.
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

/** When a class starts, in words: "Starts in 20 minutes", "Today at 13:00", "Tomorrow at 10:30",
 *  "Thursday at 09:00", or "Mon, Nov 16 at 09:00" once it's more than a week away. */
export function startsLabel(date: string, startsAt: string, today: string, timeZone?: string, now = Date.now()) {
  const time = formatTime(startsAt, timeZone);
  if (date === today) {
    return new Date(startsAt).getTime() - now < 60 * 60_000 ? `Starts ${relativeTime(startsAt, now)}` : `Today at ${time}`;
  }
  if (date === addDays(today, 1)) return `Tomorrow at ${time}`;
  if (date < addDays(today, 7)) return `${formatDay(date, { day: undefined, month: undefined })} at ${time}`;
  return `${formatDay(date, { weekday: "short", month: "short" })} at ${time}`;
}

export function formatDateTime(iso: string, timeZone?: string) {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone,
  }).format(new Date(iso));
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Value for <input type="datetime-local"> in the browser's own time zone. */
export function toLocalInput(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function greeting(timeZone?: string, now = new Date()) {
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone }).format(now),
  );
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** Today's date (YYYY-MM-DD) in a timezone. */
export function todayIn(timeZone?: string, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(now);
}

export function addDays(isoDate: string, days: number) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Monday of the week containing isoDate. */
export function startOfWeek(isoDate: string) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  return addDays(isoDate, -((d.getUTCDay() + 6) % 7));
}

/**
 * A few characters for a subject's coloured tile: the course number ("CC-310" → "310"), which
 * tells subjects apart where the class code ("BSCS24") is the same on every row and too long to
 * fit. Falls back to the first three characters.
 */
export function tileLabel(text: string | null | undefined): string {
  const course = (text ?? "").split(" · ")[0].trim();
  const number = /(\d{2,4})[A-Za-z]?\s*$/.exec(course)?.[1];
  return number ?? course.replace(/[^A-Za-z0-9+]/g, "").slice(0, 3).toUpperCase();
}
