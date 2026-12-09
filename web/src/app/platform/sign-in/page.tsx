"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { LogoMark } from "@/components/icons";
import { SignInForm } from "@/components/sign-in-form";
import { useMe } from "@/lib/queries";

/** Only platform pages are opened after signing in here, never a campus's. */
function platformNext(next: string | null) {
  return next && (next === "/platform" || next.startsWith("/platform/")) && !next.startsWith("/platform/sign-in")
    ? next
    : "/platform";
}

/**
 * The platform's own sign-in: for the people who run CampusVerse, apart from the campuses'
 * sign-in on the landing page. Whoever signs in lands in the platform area, which lets only
 * platform owners in.
 */
function PlatformSignIn() {
  const next = platformNext(useSearchParams().get("next"));
  const me = useMe();
  // Already signed in: straight to the platform area (it turns away anyone who isn't an owner).
  const signedIn = !!me.data;
  useEffect(() => {
    if (signedIn) window.location.replace(next);
  }, [signedIn, next]);

  return (
    <main className="grid min-h-screen place-items-center p-4">
      <div className="w-full max-w-[380px]">
        <div className="glass rounded-card p-6">
          <div className="mb-5 flex items-center gap-3">
            <LogoMark className="size-10" />
            <div>
              <h1 className="text-title-2 font-bold">CampusVerse Platform</h1>
              <p className="text-footnote text-ink-2">Sign in to run CampusVerse.</p>
            </div>
          </div>
          {signedIn ? (
            <p className="text-body text-ink-2" aria-busy="true">Opening the platform…</p>
          ) : (
            <SignInForm next={next} />
          )}
        </div>
        <p className="mt-4 text-center text-footnote text-ink-2">
          Looking for your campus?{" "}
          <Link href="/sign-in" className="font-semibold text-accent-ink hover:underline">Sign in to your campus</Link>
        </p>
      </div>
    </main>
  );
}

export default function PlatformSignInPage() {
  return (
    <Suspense>
      <PlatformSignIn />
    </Suspense>
  );
}
