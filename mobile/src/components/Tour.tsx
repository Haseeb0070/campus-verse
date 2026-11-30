import { useQueryClient } from "@tanstack/react-query";
import { router } from "expo-router";
import { type ComponentRef, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, useWindowDimensions, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Verse } from "@/components/verse/Verse";
import { apiFetch } from "@/lib/api";
import { useMe } from "@/lib/queries";
import { useRepsMine } from "@/lib/reps";
import { mobileTarget, type Step, stepsOf, type TourKey, toursFor } from "@/lib/tours";
import { font, useTheme } from "@/theme";

/*
 * The guided tour in the app: the screen dims except the tab or row being explained, and Verse
 * speaks beside it, step by step, in chapters, with Back, Next, Skip this part and Skip tour. It
 * starts by itself the first time someone signs in; finished or skipped, it's remembered on their
 * account (the website doesn't show it again either). More → Guided tour plays it again.
 * The steps are the website's (lib/tours.ts); targets are the bottom tabs and the rows in More,
 * which register themselves with useTourTarget.
 */

// Things the tour can point at, and taps on them (for "try it" steps).
type Spot = ComponentRef<typeof View>;
const targets = new Map<string, Spot>();
const tapListeners = new Set<(key: string) => void>();

/** Lets a tab or row be pointed at: pass the result as the `ref` of a View around it. */
export function useTourTarget(key: string) {
  return useCallback((view: Spot | null) => {
    if (view) targets.set(key, view);
    else if (targets.get(key) === view) targets.delete(key);
  }, [key]);
}

/** Call when a tour target is tapped, so a "try it" step can move on. */
export function tourTapped(key: string) {
  tapListeners.forEach((l) => l(key));
}

type Ctx = { start: (keys?: TourKey[]) => void; running: boolean };
const TourContext = createContext<Ctx>({ start: () => {}, running: false });
export const useTour = () => useContext(TourContext);

export function TourProvider({ children, enabled }: { children: React.ReactNode; enabled: boolean }) {
  const me = useMe(enabled).data;
  const reps = useRepsMine(!!me && me.kind === "student").data;
  const isRep = Object.keys(reps?.sections ?? {}).length > 0;
  const qc = useQueryClient();
  const [run, setRun] = useState<{ keys: TourKey[]; steps: Step[] } | null>(null);
  const autoTried = useRef(false);
  const mine = useMemo(() => toursFor(me, isRep), [me, isRep]);

  const start = useCallback((keys?: TourKey[]) => {
    const tours = keys ? mine.filter((t) => keys.includes(t.key)) : mine;
    if (tours.length) setRun({ keys: tours.map((t) => t.key), steps: stepsOf(tours) });
  }, [mine]);

  useEffect(() => {
    if (!enabled || autoTried.current || !me || (me.kind === "student" && reps === undefined)) return;
    autoTried.current = true;
    const unseen = mine.filter((t) => !(me.tours_seen ?? []).includes(t.key)).map((t) => t.key);
    if (!unseen.length) return;
    const t = setTimeout(() => start(unseen), 1200);
    return () => clearTimeout(t);
  }, [enabled, me, reps, mine, start]);

  const finish = useCallback(async (keys: TourKey[]) => {
    setRun(null);
    try {
      await Promise.all(keys.map((tour) => apiFetch("/api/me/tours", { method: "PUT", body: JSON.stringify({ tour, seen: true }) })));
      qc.invalidateQueries({ queryKey: ["me"] });
    } catch {
      // Not saved (offline): it may show again next time; nothing else breaks.
    }
  }, [qc]);

  return (
    <TourContext.Provider value={{ start, running: run !== null }}>
      {children}
      {run && enabled ? <Overlay steps={run.steps} onDone={() => finish(run.keys)} /> : null}
    </TourContext.Provider>
  );
}

type Box = { x: number; y: number; w: number; h: number };
const PAD = 6;

function Overlay({ steps, onDone }: { steps: Step[]; onDone: () => void }) {
  const p = useTheme();
  const me = useMe().data;
  const insets = useSafeAreaInsets();
  const { width: W, height: H } = useWindowDimensions();
  const [i, setI] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const step = steps[i];
  const last = i === steps.length - 1;
  const target = mobileTarget(step.target, me);
  const chapterSteps = steps.filter((s) => s.chapter === step.chapter);
  const nextChapter = steps.findIndex((s, n) => n > i && s.chapter !== step.chapter);
  const go = useCallback((n: number) => setI(Math.max(0, Math.min(steps.length - 1, n))), [steps.length]);
  const next = useCallback(() => (last ? onDone() : go(i + 1)), [last, onDone, go, i]);

  // Open the screen the target is on: its tab, or More for a row there.
  useEffect(() => {
    if (!target || step.tryIt) return;
    if (target.startsWith("more:")) router.navigate("/(tabs)/more");
    else if (target.startsWith("tab:") && target !== "tab:manage") {
      const tab = target.slice(4);
      router.navigate(tab === "index" ? "/(tabs)" : (`/(tabs)/${tab}` as "/(tabs)"));
    }
  }, [target, step.tryIt]);

  // Measure the target while its screen settles.
  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const measure = () => {
      const view = target ? targets.get(target) : undefined;
      if (!view) setBox(null);
      else view.measureInWindow((x, y, w, h) => setBox(w > 0 && h > 0 ? { x, y, w, h } : null));
      if (++tries < 15) timer = setTimeout(measure, 120);
    };
    measure();
    return () => clearTimeout(timer);
  }, [target, i]);

  // "Try it": tapping the real tab or row moves on.
  useEffect(() => {
    if (!step.tryIt || !target) return;
    const onTap = (key: string) => {
      if (key === target) setTimeout(next, 350);
    };
    tapListeners.add(onTap);
    return () => {
      tapListeners.delete(onTap);
    };
  }, [step.tryIt, target, next]);

  const hole = box && { x: box.x - PAD, y: box.y - PAD, w: box.w + PAD * 2, h: box.h + PAD * 2 };
  const dim = "rgba(10,20,40,0.6)";
  // The bubble goes above a target low on the screen (the tab bar), below one higher up.
  const above = hole ? hole.y > H / 2 : false;
  const bubblePos = hole
    ? above
      ? { bottom: H - hole.y + 12 }
      : { top: hole.y + hole.h + 12 }
    : { top: Math.max(insets.top + 40, H / 2 - 170) };

  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 0, top: 0, width: W, height: H, zIndex: 1000 }}>
      {hole ? (
        <>
          <View style={{ position: "absolute", left: 0, top: 0, width: W, height: Math.max(0, hole.y), backgroundColor: dim }} />
          <View style={{ position: "absolute", left: 0, top: hole.y + hole.h, width: W, bottom: 0, backgroundColor: dim }} />
          <View style={{ position: "absolute", left: 0, top: hole.y, width: Math.max(0, hole.x), height: hole.h, backgroundColor: dim }} />
          <View style={{ position: "absolute", left: hole.x + hole.w, top: hole.y, right: 0, height: hole.h, backgroundColor: dim }} />
          <View
            pointerEvents="none"
            style={{ position: "absolute", left: hole.x, top: hole.y, width: hole.w, height: hole.h, borderRadius: 14, borderWidth: 2, borderColor: p.accent }}
          />
        </>
      ) : (
        <View style={{ position: "absolute", left: 0, top: 0, width: W, height: H, backgroundColor: dim }} />
      )}

      <Animated.View
        key={i}
        entering={FadeIn.duration(180)}
        accessibilityViewIsModal
        accessibilityLiveRegion="polite"
        style={{
          position: "absolute",
          left: 16,
          right: 16,
          ...bubblePos,
          backgroundColor: p.surface,
          borderRadius: 22,
          padding: 16,
          gap: 12,
          shadowColor: "#000",
          shadowOpacity: 0.25,
          shadowRadius: 18,
          elevation: 12,
        }}
      >
        <View style={{ flexDirection: "row", gap: 12, alignItems: "flex-start" }}>
          <Verse size={52} state="calm" outline={p.surface} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: font.bold, fontSize: 11, letterSpacing: 0.6, color: p.accentInk, textTransform: "uppercase" }}>
              {step.chapter}
              {chapterSteps.length > 1 ? ` · ${chapterSteps.indexOf(step) + 1} of ${chapterSteps.length}` : ""}
            </Text>
            <Text accessibilityRole="header" style={{ fontFamily: font.bold, fontSize: 17, color: p.ink, marginTop: 2 }}>
              {step.title}
            </Text>
            <Text style={{ fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: p.ink2, marginTop: 4 }}>
              {step.text.replace("Tap Timetable.", "Tap Timetable below.").replace("Tap Chat.", "Tap Chat below.")}
              {step.tryIt && target?.startsWith("more:") ? " (It's in More.)" : ""}
            </Text>
          </View>
        </View>
        <View style={{ height: 4, borderRadius: 2, backgroundColor: p.fill, overflow: "hidden" }}>
          <View style={{ height: 4, width: `${((i + 1) / steps.length) * 100}%`, backgroundColor: p.accent }} />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <View style={{ flexDirection: "row", gap: 14 }}>
            <Pressable accessibilityRole="button" onPress={onDone} hitSlop={8}>
              <Text style={{ fontFamily: font.bold, fontSize: 13, color: p.ink2 }}>Skip tour</Text>
            </Pressable>
            {nextChapter > 0 ? (
              <Pressable accessibilityRole="button" onPress={() => go(nextChapter)} hitSlop={8}>
                <Text style={{ fontFamily: font.bold, fontSize: 13, color: p.ink2 }}>Skip part</Text>
              </Pressable>
            ) : null}
          </View>
          <View style={{ flexDirection: "row", gap: 8 }}>
            {i > 0 ? (
              <Pressable accessibilityRole="button" onPress={() => go(i - 1)}
                style={{ height: 38, paddingHorizontal: 14, borderRadius: 19, backgroundColor: p.fill, justifyContent: "center" }}>
                <Text style={{ fontFamily: font.bold, fontSize: 14, color: p.ink }}>Back</Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" onPress={next}
              style={{ height: 38, paddingHorizontal: 16, borderRadius: 19, backgroundColor: p.accent, justifyContent: "center" }}>
              <Text style={{ fontFamily: font.bold, fontSize: 14, color: p.onAccent }}>{last ? "Finish" : step.tryIt ? "Skip step" : "Next"}</Text>
            </Pressable>
          </View>
        </View>
      </Animated.View>
    </View>
  );
}
