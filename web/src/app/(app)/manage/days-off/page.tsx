"use client";

import { DaysOff } from "@/components/manage/days-off";
import { PageTitle } from "@/components/page-title";

/** Manage → Days off: exams, holidays and events with no classes. Admins and coordinators. */
export default function DaysOffPage() {
  return (
    <div className="flex flex-col gap-5">
      <header>
        <PageTitle className="text-title-1 font-bold" text="Days off" />
        <p className="mt-1 text-footnote text-ink-2">
          Days with no classes, for exams, holidays or events. Those days&apos; classes show as off with your reason,
          reminders aren&apos;t sent, and nothing about them can be changed.
        </p>
      </header>
      <DaysOff />
    </div>
  );
}
