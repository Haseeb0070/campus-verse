"use client";

import { useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LIBRARY, useGuide } from "@/components/helper/helper";
import { useTheme } from "@/components/theme-provider";
import { apiFetch } from "@/lib/api";
import { useMe } from "@/lib/queries";
import { useRepsMine } from "@/lib/reps";
import { guideColours } from "@/lib/theme";
import { type Step, type TourKey, stepsOf, toursFor } from "./steps";

/*
 * The guided tour: the screen dims except the real thing being explained, and the guide (Verse,
 * or whatever the college calls it) speaks beside it, step by step, in chapters. Back, Next, Skip
 * this part and Skip tour on every step; Esc skips, the arrow keys step. It starts by itself the
 * first time someone signs in, and once finished or skipped it's remembered on their account (so
 * the phone app doesn't show it again). Profile has "Take the tour again".
 */

type Ctx = { start: (keys?: TourKey[]) => void; running: boolean };
const TourContext = createContext<Ctx>({ start: () => {}, running: false });
export const useTour = () => useContext(TourContext);

const PAD = 8;
const BUBBLE = 340;

type Box = { x: number; y: number; w: number; h: number };

function visible(el: Element) {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
}

/** The thing to point at: the step's own target if it's on screen, else (for a menu item hidden
 *  on a phone) the More button, else nothing (the guide speaks from the middle). */
function find(target: string | undefined): { el: Element | null; viaMore: boolean } {
  if (!target) return { el: null, viaMore: false };
  const all = [...document.querySelectorAll(`[data-tour="${CSS.escape(target)}"]`)];
  const shown = all.find(visible);
  if (shown) return { el: shown, viaMore: false };
  if (target.startsWith("nav:")) {
    const more = [...document.querySelectorAll('[data-tour="nav:more"]')].find(visible);
    if (more) return { el: more, viaMore: true };
  }
  return { el: null, viaMore: false };
}

export function TourProvider({ children }: { children: React.ReactNode }) {
  const me = useMe().data;
  const repsQuery = useRepsMine(me?.kind === "student");
  const isRep = Object.keys(repsQuery.data?.sections ?? {}).length > 0;
  const queryClient = useQueryClient();
  const [run, setRun] = useState<{ keys: TourKey[]; steps: Step[] } | null>(null);
  const autoTried = useRef(false);

  const mine = useMemo(() => toursFor(me, isRep), [me, isRep]);

  const start = useCallback((keys?: TourKey[]) => {
    const tours = keys ? mine.filter((t) => keys.includes(t.key)) : mine;
    if (tours.length) setRun({ keys: tours.map((t) => t.key), steps: stepsOf(tours) });
  }, [mine]);

  const startRef = useRef(start);
  useEffect(() => {
    startRef.current = start;
  }, [start]);

  // The first time: the tours this person hasn't finished or skipped, once their roles are known.
  // The timer isn't cancelled when the account data refreshes a moment later (that used to stop
  // the tour from starting), and a failed CR/GR check doesn't hold it up.
  const repsLoading = me?.kind === "student" && repsQuery.isLoading;
  useEffect(() => {
    if (autoTried.current || !me || repsLoading) return;
    autoTried.current = true;
    const unseen = mine.filter((t) => !(me.tours_seen ?? []).includes(t.key)).map((t) => t.key);
    if (unseen.length) setTimeout(() => startRef.current(unseen), 900); // let the first page settle
  }, [me, repsLoading, mine]);

  const finish = useCallback(async (keys: TourKey[]) => {
    setRun(null);
    try {
      await Promise.all(keys.map((tour) =>
        apiFetch("/api/me/tours", { method: "PUT", body: JSON.stringify({ tour, seen: true }) })));
      await queryClient.invalidateQueries({ queryKey: ["me"] });
    } catch {
      // Not saved (offline): the tour may show again next time; nothing else breaks.
    }
  }, [queryClient]);

  return (
    <TourContext.Provider value={{ start, running: run !== null }}>
      {children}
      {run && <Overlay steps={run.steps} onDone={() => finish(run.keys)} />}
    </TourContext.Provider>
  );
}

function Overlay({ steps, onDone }: { steps: Step[]; onDone: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const { site } = useTheme();
  const name = site.guide_name || "Verse";
  const colours = guideColours(site);
  const Guide = useGuide(name, colours);
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<Box | null>(null);
  // Where the spotlight last was: on a step with nothing to point at it stays there and fades,
  // rather than shrinking to a dot and growing back.
  const [spot, setSpot] = useState<Box | null>(null);
  const [viaMore, setViaMore] = useState(false);
  const [view, setView] = useState({ w: 0, h: 0 });
  const [cardH, setCardH] = useState(200);
  const [closing, setClosing] = useState(false);
  const bubble = useRef<HTMLDivElement>(null);
  const rectRef = useRef<Box | null>(null);
  const step = steps[i];
  const last = i === steps.length - 1;
  const chapters = [...new Set(steps.map((s) => s.chapter))];
  const chapterSteps = steps.filter((s) => s.chapter === step.chapter);
  const nextChapter = steps.findIndex((s, n) => n > i && s.chapter !== step.chapter);

  // Fade out, then go: the tour never just vanishes.
  const close = useCallback(() => {
    setClosing(true);
    window.setTimeout(onDone, 240);
  }, [onDone]);
  const go = useCallback((n: number) => setI(Math.max(0, Math.min(steps.length - 1, n))), [steps.length]);
  const next = useCallback(() => (last ? close() : go(i + 1)), [last, close, go, i]);

  // Open the step's page.
  useEffect(() => {
    if (step.go && pathname !== step.go) router.push(step.go);
  }, [step, pathname, router]);

  // Follow the target as the page loads, scrolls and resizes. While the step's page is still
  // loading, everything waits where it was: moving while the new page renders made the glide
  // stutter, and the sidebar's own highlight then arrived after the spotlight. Starting once the
  // page is there, the two travel together.
  useLayoutEffect(() => {
    let frame = 0;
    let tries = 0;
    let scrolled = false;
    const put = (r: Box | null) => {
      const old = rectRef.current;
      if (r && old && r.x === old.x && r.y === old.y && r.w === old.w && r.h === old.h) return;
      if (!r && !old) return;
      rectRef.current = r;
      setRect(r);
      if (r) setSpot(r);
    };
    const measure = () => {
      setView((v) => (v.w === window.innerWidth && v.h === window.innerHeight ? v : { w: window.innerWidth, h: window.innerHeight }));
      // (Not past about 0.7 s, though: on a slow connection it moves without waiting.)
      if (step.go && window.location.pathname !== step.go && tries < 7) return;
      const found = find(step.target);
      setViaMore(found.viaMore);
      if (found.el) {
        let r = found.el.getBoundingClientRect();
        if (!scrolled && (r.bottom < 0 || r.top > window.innerHeight)) {
          scrolled = true;
          found.el.scrollIntoView({ block: "center", behavior: "smooth" });
          r = found.el.getBoundingClientRect();
        }
        put({
          x: Math.round(r.left - PAD), y: Math.round(r.top - PAD),
          w: Math.round(r.width + PAD * 2), h: Math.round(r.height + PAD * 2),
        });
      } else if (!step.target || tries > 12) {
        put(null);
      }
    };
    const loop = () => {
      measure();
      // Keep looking for a while: the page may still be loading what we point at.
      if (++tries < 40) frame = window.setTimeout(loop, 100);
    };
    loop();
    // A tap can open something (the More menu on a phone): look again just after it.
    const afterTap = () => window.setTimeout(measure, 60);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    document.addEventListener("click", afterTap, true);
    return () => {
      window.clearTimeout(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      document.removeEventListener("click", afterTap, true);
    };
  }, [step, pathname]);

  // The card's real height, so it sits exactly above a low target and never runs off screen.
  // Read before the new step is painted, so the card heads straight for its place instead of
  // setting off for one and turning towards another a frame later; the observer catches later
  // changes (fonts arriving, the window narrowing).
  useLayoutEffect(() => {
    if (bubble.current) setCardH(bubble.current.offsetHeight);
  }, [i, viaMore, view.w]);
  useLayoutEffect(() => {
    const el = bubble.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCardH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // "Try it": tapping the real thing moves the tour on.
  useEffect(() => {
    if (!step.tryIt) return;
    const found = find(step.target);
    if (!found.el || found.viaMore) return;
    const el = found.el;
    const onClick = () => window.setTimeout(next, 350);
    el.addEventListener("click", onClick);
    return () => el.removeEventListener("click", onClick);
  }, [step, viaMore, rect === null, next]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keys: Esc skips, arrows step. Focus stays in the bubble for screen readers.
  useEffect(() => {
    bubble.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") next();
      else if (e.key === "ArrowLeft") go(i - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [i, next, go, close]);

  const hole = rect;
  const width = Math.min(BUBBLE, view.w - 32);
  // Beside the target if there's room (a sidebar item), else below or above it, else centred.
  // Always placed by its top-left corner, so every move between places is one smooth slide.
  const clampY = (y: number) => Math.min(Math.max(16, y), view.h - cardH - 16);
  const clampX = (x: number) => Math.min(Math.max(16, x), view.w - width - 16);
  let x = (view.w - width) / 2;
  let y = clampY(view.h / 2 - cardH / 2);
  if (hole) {
    if (hole.x + hole.w + 16 + width < view.w - 16 && hole.w < view.w / 2) {
      x = hole.x + hole.w + 16;
      y = clampY(hole.y + hole.h / 2 - 44);
    } else if (hole.y + hole.h + 14 + cardH < view.h - 16) {
      x = clampX(hole.x);
      y = hole.y + hole.h + 14;
    } else {
      x = clampX(hole.x);
      y = clampY(hole.y - 14 - cardH);
    }
  }
  x = Math.round(x);
  y = Math.round(y);
  const text = viaMore ? `${step.text} On a phone it's under More.` : step.text;

  return (
    <div aria-live="polite">
      {/* Clicks: blocked around the spotlight, so only the real thing inside it can be tapped. */}
      {hole ? (
        <>
          <div className="fixed z-[60]" style={{ left: 0, top: 0, width: "100vw", height: Math.max(0, hole.y) }} />
          <div className="fixed z-[60]" style={{ left: 0, top: hole.y + hole.h, width: "100vw", bottom: 0 }} />
          <div className="fixed z-[60]" style={{ left: 0, top: hole.y, width: Math.max(0, hole.x), height: hole.h }} />
          <div className="fixed z-[60]" style={{ left: hole.x + hole.w, top: hole.y, right: 0, height: hole.h }} />
        </>
      ) : (
        <div className="fixed inset-0 z-[60]" />
      )}

      {/* With nothing to point at, a plain dim over everything; the spotlight fades out under it
          where it was, and fades back in when there's something to show again. */}
      <div aria-hidden="true" className="tour-dim pointer-events-none fixed inset-0 z-[60]"
        style={{ opacity: hole || closing ? 0 : 1 }} />

      {/* The spotlight: one shape whose shadow is the dim, so it glides without seams. Between
          targets of the same size only its position changes, which the browser animates off the
          main thread: a busy page can't make it stutter. */}
      {spot && (
        <div aria-hidden="true" className="tour-spot pointer-events-none fixed left-0 top-0 z-[60] rounded-[14px]"
          style={{
            width: spot.w,
            height: spot.h,
            transform: `translate3d(${spot.x}px, ${spot.y}px, 0)`,
            boxShadow: "0 0 0 2px var(--cv-accent), 0 0 0 7px color-mix(in srgb, var(--cv-accent) 22%, transparent), 0 0 0 200vmax rgb(8 16 32 / 0.6)",
            opacity: hole && !closing ? 1 : 0,
          }}>
          {step.tryIt && hole && !closing && (
            <div key={i} className="tour-pulse absolute inset-0 rounded-[14px] ring-2 ring-accent" />
          )}
        </div>
      )}

      <div ref={bubble} role="dialog" aria-modal="false" aria-labelledby="tour-title" tabIndex={-1}
        className="tour-card glass-thick fixed left-0 top-0 z-[61] flex flex-col gap-3 rounded-card p-4 shadow-xl outline-none"
        style={{
          width,
          transform: `translate3d(${x}px, ${y}px, 0)`,
          ["--x" as string]: `${x}px`,
          ["--y" as string]: `${y}px`,
          opacity: closing || !view.w ? 0 : 1,
        }}>
        <div className="flex items-start gap-3">
          <span className="shrink-0" aria-hidden="true">
            <Guide library={LIBRARY} state="calm" size={52} />
          </span>
          <div key={i} className="tour-words min-w-0 flex-1">
            <p className="text-caption font-semibold uppercase tracking-wide text-accent-ink">
              {step.chapter}{chapterSteps.length > 1 ? ` · ${chapterSteps.indexOf(step) + 1} of ${chapterSteps.length}` : ""}
            </p>
            <h2 id="tour-title" className="text-headline font-semibold">{step.title}</h2>
            <p className="mt-1 text-footnote text-ink-2">{text}</p>
          </div>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-fill" aria-hidden="true">
          <div className="h-full rounded-full bg-accent transition-[width] duration-500 ease-[cubic-bezier(0.32,0.72,0,1)]"
            style={{ width: `${((i + 1) / steps.length) * 100}%` }} />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex gap-3 text-footnote font-semibold">
            <button onClick={close} className="text-ink-2 hover:text-ink">Skip tour</button>
            {nextChapter > 0 && chapters.length > 1 && (
              <button onClick={() => go(nextChapter)} className="text-ink-2 hover:text-ink">Skip this part</button>
            )}
          </span>
          <span className="flex gap-2">
            {i > 0 && (
              <button onClick={() => go(i - 1)} className="press h-9 rounded-full bg-fill-strong px-3.5 text-footnote font-semibold">Back</button>
            )}
            <button onClick={next} className="press h-9 rounded-full bg-accent px-4 text-footnote font-semibold text-on-accent">
              {last ? "Finish" : step.tryIt ? "Skip this step" : "Next"}
            </button>
          </span>
        </div>
        <p className="sr-only">Step {i + 1} of {steps.length}. Escape skips the tour.</p>
      </div>
    </div>
  );
}
