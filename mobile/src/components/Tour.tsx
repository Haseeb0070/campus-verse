import { useQueryClient } from "@tanstack/react-query";
import * as Haptics from "expo-haptics";
import { router } from "expo-router";
import { type ComponentRef, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  FadeInDown,
  FadeOutUp,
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
const SPRING = { damping: 18, stiffness: 170, mass: 0.9 };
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
  const [hole, setHole] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const found = hole !== null;

  useEffect(() => {
    shown.set(withTiming(1, { duration: 260 }));
  }, [shown]);

  const go = useCallback((n: number) => {
    tap();
    setI(Math.max(0, Math.min(steps.length - 1, n)));
  }, [steps.length]);
  const next = useCallback(() => {
    if (last) {
      tap("success");
      onDone(true);
    } else go(i + 1);
  }, [last, onDone, go, i]);

  // Open the screen the target is on: its tab, or More for a row there.
  useEffect(() => {
    if (!target || step.tryIt) return;
    if (target.startsWith("more:")) router.navigate("/(tabs)/more");
    else if (target.startsWith("tab:") && target !== "tab:manage") {
      const tab = target.slice(4);
      router.navigate(tab === "index" ? "/(tabs)" : (`/(tabs)/${tab}` as "/(tabs)"));
    }
  }, [target, step.tryIt]);

  // Verse reacts to each step.
  useEffect(() => {
    const t = setTimeout(() => verse.current?.poke(step.act ?? "bounce", step.act === "spin" ? 1 : undefined), 180);
    return () => clearTimeout(t);
  }, [i, step.act]);

  // Find the target while its screen settles; anything below the tab bar counts as not there.
  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const measure = () => {
      const view = target ? targets.get(target) : undefined;
      if (!view) {
        setHole(null);
      } else {
        view.measureInWindow((x, y, w, h) => {
          const ok = w > 0 && h > 0 && y >= insets.top && y + h <= H;
          setHole(ok ? { x: x - PAD, y: y - PAD, w: w + PAD * 2, h: h + PAD * 2 } : null);
        });
      }
      if (++tries < 12) timer = setTimeout(measure, 110);
    };
    measure();
    return () => clearTimeout(timer);
  }, [target, i, H, insets.top]);

  // Glide the spotlight and the card to the new place.
  useEffect(() => {
    if (hole) {
      hx.set(withSpring(hole.x, SPRING));
      hy.set(withSpring(hole.y, SPRING));
      hw.set(withSpring(hole.w, SPRING));
      hh.set(withSpring(hole.h, SPRING));
    } else {
      hx.set(withSpring(W / 2, SPRING));
      hy.set(withSpring(H / 2, SPRING));
      hw.set(withSpring(0, SPRING));
      hh.set(withSpring(0, SPRING));
    }
    const top = !hole
      ? Math.max(insets.top + 24, H * 0.3)
      : hole.y + hole.h / 2 > H / 2
        ? hole.y - GAP - cardH // above a low target (the tab bar)
        : hole.y + hole.h + GAP; // below a high one
    cardTop.set(withSpring(Math.min(Math.max(insets.top + 12, top), H - cardH - insets.bottom - 12), SPRING));
  }, [hole, cardH, W, H, insets.top, insets.bottom, hx, hy, hw, hh, cardTop]);

  // "Try it": the ring pulses until the real thing is tapped.
  useEffect(() => {
    pulse.set(step.tryIt
      ? withRepeat(withSequence(withTiming(1, { duration: 650, easing: Easing.out(Easing.quad) }), withTiming(0, { duration: 650 })), -1)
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
  const ring = useAnimatedStyle(() => ({
    left: hx.value - pulse.value * 5,
    top: hy.value - pulse.value * 5,
    width: hw.value + pulse.value * 10,
    height: hh.value + pulse.value * 10,
    opacity: hw.value > 4 ? 1 - pulse.value * 0.45 : 0,
  }));
  const card = useAnimatedStyle(() => ({ transform: [{ translateY: cardTop.value }] }));

  const dots = steps.length <= 14;
  return (
    <Animated.View pointerEvents="box-none" style={[{ position: "absolute", left: 0, top: 0, width: W, height: H, zIndex: 1000 }, fade]}>
      {/* The dim, in four parts around the spotlight, so the real thing can still be tapped. */}
      <Animated.View style={[{ position: "absolute", backgroundColor: DIM }, top]} />
      <Animated.View style={[{ position: "absolute", backgroundColor: DIM }, bottom]} />
      <Animated.View style={[{ position: "absolute", backgroundColor: DIM }, left]} />
      <Animated.View style={[{ position: "absolute", backgroundColor: DIM }, right]} />
      <Animated.View pointerEvents="none" style={[{ position: "absolute", borderRadius: 16, borderWidth: 2.5, borderColor: p.accent }, ring]} />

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
          <Animated.View key={i} entering={FadeInDown.springify().damping(16)} exiting={FadeOutUp.duration(120)} style={{ flex: 1 }} accessibilityLiveRegion="polite">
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
          <Pressable accessibilityRole="button" onPress={() => onDone(false)} hitSlop={10}>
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
