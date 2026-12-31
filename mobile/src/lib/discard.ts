import { usePreventRemove } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { confirm } from "./confirm";

/**
 * Keeps half-done work from being thrown away: while `dirty`, going back (button, swipe or the
 * Android back key) asks "Discard your changes?" first.
 *
 * Returns `release`: call it right before leaving after a successful save, so the screen can
 * close without asking.
 */
export function useDiscardGuard(dirty: boolean, message = "What you've entered here will be lost.") {
  const [released, setReleased] = useState(false);
  const pending = useRef<null | (() => void)>(null);
  const disable = usePreventRemove(dirty && !released, ({ repeat }) => {
    void confirm({ title: "Discard your changes?", message, ok: "Discard", cancel: "Keep editing", destructive: true }).then(
      (ok) => {
        if (!ok) return;
        pending.current = repeat;
        setReleased(true);
      },
    );
  });
  // Leave once the guard is off (the state change has to land before the retry goes through).
  useEffect(() => {
    if (released && pending.current) {
      const go = pending.current;
      pending.current = null;
      go();
    }
  }, [released]);
  return useCallback(() => {
    disable();
    setReleased(true);
  }, [disable]);
}
