import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { type ComponentRef, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  FadeIn,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { celebrate } from "@/components/Celebrate";
import { Verse, type VerseHandle } from "@/components/verse/Verse";
import { apiFetch } from "@/lib/api";
import { useMe } from "@/lib/queries";
import { useRepsMine } from "@/lib/reps";
import { type Step, stepsOf, type TourKey, toursFor } from "@/lib/tours";
import { font, useTheme } from "@/theme";

/*
 * The guided tour in the app. The screen dims except the tab or row being explained; between
 * steps the spotlight glides to the next one, the card slides to its new place and Verse hops,
 * nods or spins. "Try it" steps pulse until the real thing is tapped. A light tap of haptics on
 * each step, confetti at the end. It starts by itself the first time someone opens the app
 * signed in; finished or skipped, it's remembered on their account (the website won't show its
 * tour again either). More → Guided tour plays it again.
 */

type Hole = { x: number; y: number; w: number; h: number };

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
  const repsQuery = useRepsMine(enabled && !!me && me.kind === "student");
  const isRep = Object.keys(repsQuery.data?.sections ?? {}).length > 0;
  const qc = useQueryClient();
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

  // The first time: once the account (and, for a student, whether they're CR or GR) is known.
  // The timer isn't cancelled when the account refreshes a moment later (the app shows the saved
  // copy first), which used to stop the tour from ever starting.
  const repsLoading = me?.kind === "student" && repsQuery.isLoading;
  useEffect(() => {
    if (!enabled || autoTried.current || !me || repsLoading) return;
    autoTried.current = true;
    const unseen = mine.filter((t) => !(me.tours_seen ?? []).includes(t.key)).map((t) => t.key);
    if (unseen.length) setTimeout(() => startRef.current(unseen), 1200);
  }, [enabled, me, repsLoading, mine]);

  const finish = useCallback(async (keys: TourKey[], completed: boolean) => {
    setRun(null);
    if (completed) celebrate("You're all set!");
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
      {run && enabled ? <Overlay steps={run.steps} onDone={(completed) => finish(run.keys, completed)} /> : null}
    </TourContext.Provider>
  );
}

const PAD = 6;
const GAP = 14;
// One calm curve for every move (quick to leave, long to settle): no wobble, no overshoot.
const MOVE = { duration: 480, easing: Easing.bezier(0.32, 0.72, 0, 1) };
const DIM = "rgba(8,16,32,0.66)";

function tap(style: "light" | "success" = "light") {
  if (Platform.OS === "web") return;
  if (style === "success") Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
  else Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

function Overlay({ steps, onDone }: { steps: Step[]; onDone: (completed: boolean) => void }) {
  const p = useTheme();
  const insets = useSafeAreaInsets();
  const { width: W, height: H } = useWindowDimensions();
  const [i, setI] = useState(0);
  const [cardH, setCardH] = useState(170);
  const verse = useRef<VerseHandle>(null);
  const step = steps[i];
  const last = i === steps.length - 1;
  const target = step.target;

  // The spotlight (x, y, width, height) and the card's top glide from step to step.
  const hx = useSharedValue(W / 2);
  const hy = useSharedValue(H / 2);
  const hw = useSharedValue(0);
  const hh = useSharedValue(0);
  const cardTop = useSharedValue(H * 0.32);
  const pulse = useSharedValue(0);
  const shown = useSharedValue(0);
  const [hole, setHole] = useState<Hole | null>(null);
  const placed = useRef(false);
  const found = hole !== null;

  useEffect(() => {
    shown.set(withTiming(1, { duration: 260 }));
  }, [shown]);

  const go = useCallback((n: number) => {
    tap();
    setI(Math.max(0, Math.min(steps.length - 1, n)));
  }, [steps.length]);
  // Fade out, then go: the tour never just vanishes.
  const close = useCallback((completed: boolean) => {
    shown.set(withTiming(0, { duration: 200 }));
    setTimeout(() => onDone(completed), 200);
  }, [onDone, shown]);
  const next = useCallback(() => {
    if (last) {
      tap("success");
      close(true);
    } else go(i + 1);
  }, [last, close, go, i]);

  // Open the screen the target is on: its tab, or More for a row there.
  useEffect(() => {
    if (!target || step.tryIt) return;
    if (target.startsWith("more:")) router.navigate("/(tabs)/more");
    else if (target.startsWith("tab:") && target !== "tab:manage") {
      const tab = target.slice(4);
      router.navigate(tab === "index" ? "/(tabs)" : (`/(tabs)/${tab}` as "/(tabs)"));
    }
  }, [target, step.tryIt]);

  // Verse greets at the start and cheers at the end; in between it only changes mood, so the
  // card isn't hopping about on every step.
  useEffect(() => {
    if (i !== 0 && !last) return;
    const t = setTimeout(() => verse.current?.poke(step.act ?? "bounce", step.act === "spin" ? 1 : undefined), 260);
    return () => clearTimeout(t);
  }, [i, last, step.act]);

  // Find the target while its screen settles; anything below the tab bar counts as not there.
  // Until it turns up, the spotlight stays where it was (it used to fly to the middle of the
  // screen and back, a zig-zag on every step that opened another screen).
  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const same = (a: Hole | null, b: Hole | null) =>
      a === b || (!!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h);
    const put = (h: Hole | null) => setHole((old) => (same(old, h) ? old : h));
    const measure = () => {
      const view = target ? targets.get(target) : undefined;
      const giveUp = !target || tries >= 8;
      if (!view) {
        if (giveUp) put(null);
      } else {
        view.measureInWindow((x, y, w, h) => {
          const ok = w > 0 && h > 0 && y >= insets.top && y + h <= H;
          if (ok) put({ x: Math.round(x - PAD), y: Math.round(y - PAD), w: Math.round(w + PAD * 2), h: Math.round(h + PAD * 2) });
          else if (giveUp) put(null);
        });
      }
      if (++tries < 12) timer = setTimeout(measure, 110);
    };
    measure();
    return () => clearTimeout(timer);
  }, [target, i, H, insets.top]);

  // Glide the spotlight and the card to the new place, together, on one curve.
  useEffect(() => {
    const top = !hole
      ? Math.max(insets.top + 24, H * 0.3)
      : hole.y + hole.h / 2 > H / 2
        ? hole.y - GAP - cardH // above a low target (the tab bar)
        : hole.y + hole.h + GAP; // below a high one
    const cardY = Math.min(Math.max(insets.top + 12, top), H - cardH - insets.bottom - 12);
    // With nothing to point at, the spotlight closes into the card: the whole screen dims.
    const to = hole ?? { x: W / 2, y: cardY + cardH / 2, w: 0, h: 0 };
    // The first place is taken at once (the overlay fades in there); after that, everything glides.
    const move = (v: typeof hx, n: number) => v.set(placed.current ? withTiming(n, MOVE) : n);
    move(hx, to.x);
    move(hy, to.y);
    move(hw, to.w);
    move(hh, to.h);
    move(cardTop, cardY);
    placed.current = true;
  }, [hole, cardH, W, H, insets.top, insets.bottom, hx, hy, hw, hh, cardTop]);

  // "Try it": the ring pulses until the real thing is tapped.
  useEffect(() => {
    pulse.set(step.tryIt
      ? withRepeat(withSequence(withTiming(1, { duration: 1100, easing: Easing.bezier(0.16, 1, 0.3, 1) }), withTiming(0, { duration: 0 })), -1)
      : withTiming(0, { duration: 150 }));
  }, [step.tryIt, i, pulse]);
  useEffect(() => {
    if (!step.tryIt || !target) return;
    const onTap = (key: string) => {
      if (key !== target) return;
      tap("success");
      verse.current?.poke("spin", 1);
      setTimeout(next, 450);
    };
    tapListeners.add(onTap);
    return () => {
      tapListeners.delete(onTap);
    };
  }, [step.tryIt, target, next]);

  const fade = useAnimatedStyle(() => ({ opacity: shown.value }));
  // The four parts share whole-pixel edges, so they meet with no gap and no overlap.
  const top = useAnimatedStyle(() => ({ left: 0, top: 0, width: W, height: Math.max(0, Math.round(hy.value)) }));
  const bottom = useAnimatedStyle(() => {
    const y = Math.round(hy.value) + Math.round(hh.value);
    return { left: 0, top: y, width: W, height: Math.max(0, H - y) };
  });
  const left = useAnimatedStyle(() => ({
    left: 0, top: Math.round(hy.value), width: Math.max(0, Math.round(hx.value)), height: Math.round(hh.value),
  }));
  const right = useAnimatedStyle(() => {
    const x = Math.round(hx.value) + Math.round(hw.value);
    return { left: x, top: Math.round(hy.value), width: Math.max(0, W - x), height: Math.round(hh.value) };
  });
  // What you see: one shape with a very thick border, whose inner edge is the spotlight. The
  // inner corners are rounded like the ring, so no square corners of page show around it.
  const BIG = Math.ceil(Math.max(W, H) * 2);
  const dim = useAnimatedStyle(() => {
    const r = Math.min(16, hw.value / 2, hh.value / 2);
    return {
      left: hx.value - BIG,
      top: hy.value - BIG,
      width: hw.value + BIG * 2,
      height: hh.value + BIG * 2,
      borderRadius: BIG + r,
    };
  });
  const ring = useAnimatedStyle(() => ({
    left: hx.value,
    top: hy.value,
    width: hw.value,
    height: hh.value,
    opacity: hw.value > 4 ? 1 : 0,
  }));
  // "Try it": a soft halo breathes out from the ring; the ring itself stays put.
  const halo = useAnimatedStyle(() => ({
    left: hx.value - pulse.value * 9,
    top: hy.value - pulse.value * 9,
    width: hw.value + pulse.value * 18,
    height: hh.value + pulse.value * 18,
    opacity: hw.value > 4 && pulse.value > 0 ? 0.75 * (1 - pulse.value) : 0,
  }));
  const card = useAnimatedStyle(() => ({ transform: [{ translateY: cardTop.value }] }));

  const dots = steps.length <= 14;
  return (
    <Animated.View pointerEvents="box-none" style={[{ position: "absolute", left: 0, top: 0, width: W, height: H, zIndex: 1000 }, fade]}>
      {/* Taps: blocked in four clear parts around the spotlight, so the real thing can be tapped. */}
      <Animated.View style={[{ position: "absolute" }, top]} />
      <Animated.View style={[{ position: "absolute" }, bottom]} />
      <Animated.View style={[{ position: "absolute" }, left]} />
      <Animated.View style={[{ position: "absolute" }, right]} />
      <Animated.View pointerEvents="none" style={[{ position: "absolute", borderWidth: BIG, borderColor: DIM }, dim]} />
      <Animated.View pointerEvents="none" style={[{ position: "absolute", borderRadius: 16, borderWidth: 2.5, borderColor: p.accent }, ring]} />
      <Animated.View pointerEvents="none" style={[{ position: "absolute", borderRadius: 20, borderWidth: 2, borderColor: p.accent }, halo]} />

      <Animated.View
        accessibilityViewIsModal
        onLayout={(e) => setCardH(Math.round(e.nativeEvent.layout.height))}
        style={[
          {
            position: "absolute",
            left: 14,
            right: 14,
            top: 0,
            backgroundColor: p.surface,
            borderRadius: 22,
            paddingVertical: 12,
            paddingHorizontal: 14,
            gap: 10,
            shadowColor: "#000",
            shadowOpacity: 0.28,
            shadowRadius: 20,
            shadowOffset: { width: 0, height: 8 },
            elevation: 14,
          },
          card,
        ]}
      >
        <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
          <Verse ref={verse} size={46} state={step.mood ?? "calm"} outline={p.surface} />
          {/* The words slide in fresh for every step. */}
          <Animated.View key={i} entering={FadeIn.duration(260).delay(90)} style={{ flex: 1 }} accessibilityLiveRegion="polite">
            <Text accessibilityRole="header" numberOfLines={1} style={{ fontFamily: font.bold, fontSize: 16, color: p.ink }}>
              {step.title}
            </Text>
            <Text numberOfLines={3} style={{ fontFamily: font.regular, fontSize: 13.5, lineHeight: 19, color: p.ink2, marginTop: 2 }}>
              {step.text}
              {step.tryIt && !found ? " (Tap Next to carry on.)" : ""}
            </Text>
          </Animated.View>
        </View>

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <Pressable accessibilityRole="button" onPress={() => close(false)} hitSlop={10}>
            <Text style={{ fontFamily: font.bold, fontSize: 13, color: p.ink2 }}>Skip</Text>
          </Pressable>
          {dots ? (
            <View accessibilityLabel={`Step ${i + 1} of ${steps.length}`} style={{ flexDirection: "row", gap: 4, alignItems: "center" }}>
              {steps.map((_, n) => (
                <Dot key={n} on={n === i} past={n < i} />
              ))}
            </View>
          ) : (
            <Text style={{ fontFamily: font.bold, fontSize: 12, color: p.ink3 }}>{`${i + 1} / ${steps.length}`}</Text>
          )}
          <View style={{ flexDirection: "row", gap: 6 }}>
            {i > 0 ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => go(i - 1)}
                style={{ height: 36, width: 36, borderRadius: 18, backgroundColor: p.fill, alignItems: "center", justifyContent: "center" }}>
                <Text style={{ fontFamily: font.bold, fontSize: 16, color: p.ink }}>‹</Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" onPress={next}
              style={{ height: 36, paddingHorizontal: 16, borderRadius: 18, backgroundColor: step.tryIt ? p.fill : p.accent, justifyContent: "center" }}>
              <Text style={{ fontFamily: font.bold, fontSize: 14, color: step.tryIt ? p.ink : p.onAccent }}>
                {last ? "Let's go!" : step.tryIt ? "Next" : i === 0 ? "Show me" : "Next"}
              </Text>
            </Pressable>
          </View>
        </View>
      </Animated.View>
    </Animated.View>
  );
}

/** A progress dot: the current one stretches into a pill. */
function Dot({ on, past }: { on: boolean; past: boolean }) {
  const p = useTheme();
  const width = useSharedValue(on ? 16 : 6);
  useEffect(() => {
    width.set(withSpring(on ? 16 : 6, { damping: 15, stiffness: 220 }));
  }, [on, width]);
  const style = useAnimatedStyle(() => ({ width: width.value }));
  return <Animated.View style={[{ height: 6, borderRadius: 3, backgroundColor: on || past ? p.accent : p.line }, style]} />;
}
