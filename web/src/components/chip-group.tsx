"use client";

import { useSyncExternalStore } from "react";
import JellyRadio from "@/components/reactbits/JellyRadio";

export interface ChipOption<T extends string> {
  value: T;
  label: React.ReactNode;
}

/**
 * A row of filter chips (one choice at a time) on a glass pill. React Bits' JellyRadio: the
 * chosen chip swells a little and nudges its neighbours aside on a spring. Arrow keys move the
 * choice, as in any radio group. Reduced motion jumps straight to the new state.
 */
// Phones and touch screens get 44px chips, the smallest comfortable size for a finger.
const TOUCH = "(max-width: 639px), (pointer: coarse)";
function subscribe(onChange: () => void) {
  const query = window.matchMedia(TOUCH);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
function useTouchSize() {
  return useSyncExternalStore(subscribe, () => window.matchMedia(TOUCH).matches, () => false);
}

export function ChipGroup<T extends string>({
  options,
  value,
  onChange,
  label,
  className = "",
}: {
  options: ChipOption<T>[];
  value: T;
  onChange: (value: T) => void;
  /** Names the group for screen readers ("Show", "Period"). */
  label: string;
  /** Classes for the pill around the chips (width, wrapping, self-alignment). */
  className?: string;
}) {
  const touch = useTouchSize();
  return (
    <div className={`glass max-w-full overflow-x-auto rounded-full ${className}`}>
      <JellyRadio
        items={options}
        value={value}
        onChange={(v) => onChange(v as T)}
        ariaLabel={label}
        chipColor="transparent"
        activeColor="var(--cv-accent)"
        textColor="var(--cv-ink-2)"
        activeTextColor="var(--cv-on-accent)"
        size={touch ? "lg" : "md"}
        gap={2}
        radius={999}
        swell={0.06}
        barge={3}
        shrink={0.02}
        jelly={0.8}
        bounce={0.3}
        className="whitespace-nowrap font-semibold"
      />
    </div>
  );
}
