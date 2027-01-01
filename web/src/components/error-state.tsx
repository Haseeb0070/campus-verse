"use client";

import { ApiError } from "@/lib/api";

/**
 * What a screen shows when its data failed to load: a plain reason and a Try again button. Use it
 * instead of the empty state whenever a query has `isError`, so a failed load never pretends there
 * is nothing there. `what` names the thing ("this event", "your notifications").
 */
export function ErrorState({ error, onRetry, what = "this", compact = false }: {
  error?: unknown;
  onRetry?: () => void;
  what?: string;
  compact?: boolean;
}) {
  const status = error instanceof ApiError ? error.status : undefined;
  const message =
    status === 404
      ? `We couldn't find ${what}. It may have been removed.`
      : status === 403
        ? `You don't have access to ${what}.`
        : `Couldn't load ${what}. Check your connection and try again.`;
  const canRetry = onRetry && status !== 404 && status !== 403;
  return (
    <div
      role="alert"
      className={`glass flex flex-wrap items-center justify-between gap-3 rounded-card ${compact ? "px-4 py-3" : "px-5 py-4"}`}
    >
      <p className="text-body text-ink-2">{message}</p>
      {canRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="press inline-flex h-9 shrink-0 items-center justify-center rounded-full bg-fill-strong px-4 text-footnote font-semibold max-sm:min-h-11"
        >
          Try again
        </button>
      )}
    </div>
  );
}
