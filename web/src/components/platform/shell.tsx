"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { AppearanceToggle } from "@/components/appearance-toggle";
import { LogoMark, SignOutIcon } from "@/components/icons";
import { ApiError } from "@/lib/api";
import { signOut } from "@/lib/auth";
import { reportError } from "@/lib/errors";
import { useCollegeRequests } from "@/lib/platform";
import { useMe } from "@/lib/queries";
import { button } from "./parts";

const NAV = [
  { href: "/platform", label: "Campuses" },
  { href: "/platform/requests", label: "Requests" },
  { href: "/platform/usage", label: "Usage & limits" },
] as const;

const TITLES: [string, string][] = [
  ["/platform/requests", "Requests"],
  ["/platform/usage", "Usage & limits"],
  ["/platform/colleges", "Campus"],
  ["/platform", "Campuses"],
];

function Centered({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen place-items-center p-4">
      <div className="glass w-full max-w-sm rounded-card p-6 text-center">{children}</div>
    </div>
  );
}

/**
 * The platform area's frame: its own top bar and navigation, nothing of a campus's app. Only
 * platform owners get in. Signed out: the platform's own sign-in. Signed in as anyone else:
 * a plain refusal with a way back to their campus.
 */
export function PlatformShell({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const pathname = usePathname();
  const queryClient = useQueryClient();
  const [signingOut, setSigningOut] = useState(false);
  const owner = !!me.data?.platform_owner;
  const waiting = (useCollegeRequests(owner).data ?? []).filter((r) => r.status === "waiting").length;

  const unauthorized = me.error instanceof ApiError && me.error.status === 401;
  useEffect(() => {
    if (unauthorized) window.location.replace(`/platform/sign-in?next=${encodeURIComponent(pathname)}`);
  }, [unauthorized, pathname]);

  // Name the page in the browser tab: "Requests · CampusVerse Platform". Next writes the
  // layout's title into <head> after hydration, so reapply ours whenever the head changes.
  useEffect(() => {
    const page = TITLES.find(([prefix]) => pathname === prefix || pathname.startsWith(`${prefix}/`))?.[1];
    const title = page ? `${page} · CampusVerse Platform` : "CampusVerse Platform";
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    const watch = new MutationObserver(apply);
    watch.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => watch.disconnect();
  }, [pathname]);

  async function handleSignOut() {
    setSigningOut(true);
    try {
      await signOut();
    } catch {
      setSigningOut(false);
      reportError("Couldn't sign you out. Check your connection and try again.");
      return;
    }
    queryClient.clear();
    // A full page load: nothing of this account stays in the page's memory.
    window.location.replace("/platform/sign-in");
  }

  if (me.isPending || unauthorized) {
    return <div className="min-h-screen" aria-busy="true" aria-label="Loading" />;
  }
  if (me.isError) {
    return (
      <Centered>
        <p className="text-headline font-semibold">CampusVerse isn&apos;t responding</p>
        <p className="mt-1 text-body text-ink-2">Check your connection, then try again.</p>
        <button onClick={() => me.refetch()} className={`${button.primary} mt-4`}>Try again</button>
      </Centered>
    );
  }

  const user = me.data;
  if (!user.platform_owner) {
    return (
      <Centered>
        <LogoMark className="mx-auto size-10" />
        <h1 className="mt-4 text-title-2 font-bold">This area is for running CampusVerse</h1>
        <p className="mt-1 text-body text-ink-2">
          You&apos;re signed in as {user.email}, which isn&apos;t a platform owner&apos;s account.
        </p>
        <div className="mt-5 flex flex-col gap-2">
          {user.institution && (
            // A full page load, so the campus app starts in the campus's own look.
            <a href="/today" className={button.primary}>Go to {user.institution.name}</a>
          )}
          <button onClick={handleSignOut} disabled={signingOut} className={button.quiet}>
            {signingOut ? "Signing out…" : "Sign in with another account"}
          </button>
        </div>
      </Centered>
    );
  }

  const isActive = (href: string) =>
    href === "/platform"
      ? pathname === "/platform" || pathname.startsWith("/platform/colleges")
      : pathname === href || pathname.startsWith(`${href}/`);

  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:top-3 focus-visible:left-3 focus-visible:z-50 focus-visible:rounded-control focus-visible:bg-accent focus-visible:px-4 focus-visible:py-2.5 focus-visible:text-footnote focus-visible:font-semibold focus-visible:text-on-accent"
      >
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-divider bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-1 px-4 sm:px-6">
          <Link href="/platform" className="flex h-14 items-center gap-2.5">
            <LogoMark className="size-8" />
            <span className="text-headline font-bold max-[420px]:sr-only">CampusVerse</span>
            <span className="rounded-control bg-fill-strong px-2 py-0.5 text-caption font-semibold text-ink-2">Platform</span>
          </Link>
          <nav aria-label="Platform" className="order-3 -mx-1 flex w-full gap-1 overflow-x-auto md:order-none md:mx-0 md:w-auto">
            {NAV.map((item) => {
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex h-12 shrink-0 items-center gap-2 border-b-2 px-3 text-footnote font-semibold md:h-14 ${
                    active ? "border-accent text-ink" : "border-transparent text-ink-2 hover:text-ink"
                  }`}
                >
                  {item.label}
                  {item.href === "/platform/requests" && waiting > 0 && (
                    <span className="rounded-full bg-accent px-1.5 text-caption font-bold text-on-accent tabular-nums">
                      {waiting}
                      <span className="sr-only"> waiting</span>
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <span className="mr-2 hidden max-w-48 truncate text-footnote text-ink-2 lg:block" title={user.email}>
              {user.full_name}
            </span>
            {user.institution && (
              // A full page load, so the campus app starts in the campus's own look.
              <a href="/today" className="press hidden h-9 items-center rounded-control px-3 text-footnote font-semibold text-ink-2 hover:bg-fill sm:flex"
                title={`Open ${user.institution.name}`}>
                My campus
              </a>
            )}
            <AppearanceToggle className="press grid size-9 place-items-center rounded-control text-ink-2 hover:bg-fill max-sm:size-11" />
            <button onClick={handleSignOut} disabled={signingOut} aria-label="Sign out" title="Sign out"
              className="press grid size-9 place-items-center rounded-control text-ink-2 hover:bg-fill disabled:opacity-60 max-sm:size-11">
              <SignOutIcon className="size-5" />
            </button>
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-6 sm:px-6 sm:py-8">
        {children}
      </main>
    </div>
  );
}
