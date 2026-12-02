"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronLeftIcon } from "@/components/icons";
import { manageGroupsFor } from "@/components/manage/nav";
import { useMe } from "@/lib/queries";

export default function ManageLayout({ children }: { children: React.ReactNode }) {
  const me = useMe().data;
  const pathname = usePathname();
  if (!me) return null;
  const admin = me.roles.includes("institution_admin");
  const coordinator = me.roles.includes("department_coordinator");
  // Coordinators manage their departments' courses and sections and see their people and
  // report, nothing else here.
  const allowed =
    admin ||
    (coordinator && (pathname.startsWith("/manage/academic") || pathname.startsWith("/manage/department")
      || pathname.startsWith("/manage/days-off") || pathname.startsWith("/manage/timetable")));
  if (!allowed) {
    return (
      <div className="glass mx-auto max-w-xl rounded-card p-6">
        <p className="text-headline font-semibold">This area is for campus admins</p>
        <p className="mt-1 text-body text-ink-2">Ask an admin if you need access.</p>
      </div>
    );
  }

  const groups = manageGroupsFor(admin);
  const links = groups.flatMap((g) => g.links);
  const isActive = (href: string) => (href === "/manage" ? pathname === href : pathname.startsWith(href));
  const current = links.filter((l) => isActive(l.href)).sort((a, b) => b.href.length - a.href.length)[0];
  const onHome = pathname === "/manage";

  return (
    <div className="mx-auto flex w-full max-w-[1400px] gap-8">
      {/* Wide screens: every Manage page in groups, always in view. */}
      <nav aria-label="Manage" className="hidden w-60 shrink-0 lg:block">
        <div className="sticky top-6 flex flex-col gap-5">
          {admin && (
            <Link
              href="/manage"
              aria-current={pathname === "/manage" ? "page" : undefined}
              className={`press flex h-10 items-center rounded-control px-3 text-body font-semibold ${
                pathname === "/manage" ? "bg-accent text-on-accent" : "hover:bg-fill"
              }`}
            >
              Overview
            </Link>
          )}
          {groups.map((g) => (
            <div key={g.title} className="flex flex-col gap-0.5">
              <p className="px-3 pb-1 text-caption font-semibold uppercase tracking-wide text-ink-3">{g.title}</p>
              {g.links.map((l) => {
                const active = current?.href === l.href;
                return (
                  <Link
                    key={l.href}
                    href={l.href}
                    data-tour={`nav:${l.href}`}
                    aria-current={active ? "page" : undefined}
                    className={`press flex h-10 items-center rounded-control px-3 text-body ${
                      active ? "bg-accent font-semibold text-on-accent" : "text-ink hover:bg-fill"
                    }`}
                  >
                    {l.label}
                  </Link>
                );
              })}
            </div>
          ))}
        </div>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col gap-5">
        {/* Phones and tablets: admins step back to the Manage list instead of scrolling a long row
            of tabs; coordinators have only a few pages, so they keep a short row. */}
        {!admin && links.length > 1 && (
          <nav aria-label="Manage" className="glass flex max-w-full gap-1 self-start overflow-x-auto rounded-full p-1 lg:hidden">
            {links.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                aria-current={current?.href === l.href ? "page" : undefined}
                className={`press inline-flex h-10 items-center whitespace-nowrap rounded-full px-4 text-footnote font-semibold ${
                  current?.href === l.href ? "bg-accent text-on-accent" : "text-ink-2 hover:bg-fill"
                }`}
              >
                {l.label}
              </Link>
            ))}
          </nav>
        )}
        {admin && !onHome && (
          <Link
            href="/manage"
            className="press -ml-2 inline-flex h-11 items-center gap-1 self-start rounded-full pl-1 pr-3 text-body font-semibold text-accent-ink hover:bg-fill lg:hidden"
          >
            <ChevronLeftIcon className="size-5" />
            Manage
          </Link>
        )}
        {children}
      </div>
    </div>
  );
}
