"use client";

import Link from "next/link";
import { AnimatedNumber } from "@/components/animated-number";
import { ChevronRightIcon } from "@/components/icons";
import { manageGroupsFor } from "@/components/manage/nav";
import { formatDay, formatDateTime } from "@/lib/format";
import { useAudit, useOverview } from "@/lib/manage";
import { useMe } from "@/lib/queries";
import { PageTitle } from "@/components/page-title";
import { ErrorState } from "@/components/error-state";
import { Loading } from "@/components/skeleton";
import { auditLabel } from "@/components/manage/audit-labels";

export default function ManageOverview() {
  const me = useMe().data;
  const tz = me?.institution?.timezone;
  const overview = useOverview();
  const data = overview.data;
  const audit = useAudit("");
  const recent = audit.data?.slice(0, 6);
  const groups = manageGroupsFor(true);

  const tiles = data
    ? [
        ["Students", data.students, `${data.invited} invited, not signed up yet`],
        ["Teachers", data.teachers, `${data.staff} staff`],
        ["Active subjects", data.sections, `across ${data.departments} departments`],
        ["Signed in this week", data.signed_in_week, `of ${data.active_people} active people`],
      ]
    : [];

  const attention = [
    ...(data?.pending_imports
      ? [{ text: `${data.pending_imports} timetable import waiting for review`, href: "/manage/import", cta: "Review" }]
      : []),
    ...(data?.room_clashes ?? []).map((c) => ({
      text: `${c.room} is double-booked ${formatDay(c.date, { month: "short" })} at ${c.time}: ${c.classes.join(" and ")}`,
      href: "/timetable",
      cta: "See timetable",
    })),
  ];

  return (
    <>
      <header>
        <p className="text-body font-semibold text-ink-2">{me?.institution?.name}</p>
        <PageTitle className="mt-1 text-large-title font-bold" text="Manage" />
      </header>

      {me && !me.two_step && (
        <div className="glass flex flex-wrap items-center gap-3 rounded-card p-4">
          <span className="min-w-0 flex-1 basis-56">
            <span className="block text-body font-semibold">Turn on two-step sign-in</span>
            <span className="block text-footnote text-ink-2">
              Your account can change everyone&apos;s access. A code from your phone keeps it safe
              even if your password leaks.
            </span>
          </span>
          <Link href="/profile" className="press inline-flex h-11 items-center rounded-full bg-accent px-4 text-footnote font-semibold text-on-accent">
            Set it up
          </Link>
        </div>
      )}

      {/* Only shown when something is waiting, so the first screen stays calm. */}
      {attention.length > 0 && (
        <section aria-labelledby="att-h" className="glass rounded-card p-4 sm:p-6">
          <h2 id="att-h" className="mb-2 px-1 text-headline font-semibold sm:text-title-2 sm:font-bold">Needs your attention</h2>
          <ul className="flex flex-col gap-1">
            {attention.slice(0, 3).map((a) => (
              <li key={a.text} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-row p-2.5 hover:bg-fill">
                <span className="size-2.5 shrink-0 rounded-full bg-warning" aria-hidden="true" />
                <span className="min-w-0 flex-1 basis-48 text-body">{a.text}</span>
                <Link href={a.href} className="press inline-flex h-11 items-center rounded-full bg-fill-strong px-4 text-footnote font-semibold sm:h-9">
                  {a.cta}
                </Link>
              </li>
            ))}
          </ul>
          {attention.length > 3 && (
            <Link href="/timetable" className="press mt-1 inline-flex h-11 items-center rounded-full px-3 text-footnote font-semibold text-accent-ink hover:bg-fill">
              {attention.length - 3} more in the timetable
            </Link>
          )}
        </section>
      )}

      {/* Phones and tablets have no side menu: every Manage page, in the same groups. */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:hidden">
        {groups.map((g) => (
          <section key={g.title} aria-label={g.title} className="flex flex-col gap-1.5">
            <h2 className="px-4 text-caption font-semibold uppercase tracking-wide text-ink-3">{g.title}</h2>
            <ul className="glass flex flex-col rounded-card p-1.5">
              {g.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="press flex min-h-14 items-center gap-3 rounded-row px-3 py-2 hover:bg-fill">
                    <span className="min-w-0 flex-1">
                      <span className="block text-body font-semibold">{l.label}</span>
                      <span className="block text-footnote text-ink-2">{l.detail}</span>
                    </span>
                    <ChevronRightIcon className="size-4 shrink-0 text-ink-3" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      {overview.isPending && <Loading kind="cards" rows={4} />}
      {overview.isError && (
        <ErrorState error={overview.error} onRetry={() => overview.refetch()} what="the campus overview" />
      )}
      <section aria-label="Campus at a glance" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {tiles.map(([label, value, sub]) => (
          <div key={String(label)} className="glass rounded-card p-4 sm:p-5">
            <p className="text-footnote font-semibold text-ink-2">{label}</p>
            <p className="mt-1 text-title-2 font-bold tabular-nums sm:text-title-1">
              {typeof value === "string" || typeof value === "number" ? <AnimatedNumber value={value} /> : value}
            </p>
            <p className="text-caption text-ink-3 sm:text-footnote">{sub}</p>
          </div>
        ))}
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {data && attention.length === 0 && (
          <section aria-labelledby="att-h" className="glass rounded-card p-6">
            <h2 id="att-h" className="mb-1 text-title-2 font-bold">Needs your attention</h2>
            <p className="text-body text-ink-2">Nothing right now. No room clashes in the coming week.</p>
          </section>
        )}

        <section aria-labelledby="recent-h" className={`glass rounded-card p-4 sm:p-6 ${data && attention.length === 0 ? "" : "xl:col-span-2"}`}>
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h2 id="recent-h" className="text-headline font-semibold sm:text-title-2 sm:font-bold">Recent changes</h2>
            <Link href="/manage/audit" className="-my-2 inline-flex h-11 items-center text-footnote font-semibold text-accent-ink">
              Full audit log
            </Link>
          </div>
          {audit.isPending && <Loading rows={3} />}
          {audit.isError && <ErrorState compact error={audit.error} onRetry={() => audit.refetch()} what="recent changes" />}
          {audit.isSuccess && audit.data.length === 0 && <p className="text-body text-ink-2">No changes yet.</p>}
          <ul className="flex flex-col">
            {recent?.map((e) => (
              <li key={e.id} className="flex flex-col gap-0.5 border-b border-divider py-2.5 last:border-0 sm:flex-row sm:gap-3">
                <span className="shrink-0 text-footnote text-ink-3 tabular-nums sm:w-36">
                  {formatDateTime(e.created_at, tz)}
                </span>
                <span className="min-w-0 break-words text-footnote">
                  <span className="font-semibold">{e.actor ?? "System"}</span> · {auditLabel(e.action)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
