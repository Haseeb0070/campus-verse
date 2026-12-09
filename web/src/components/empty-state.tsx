"use client";

import Link from "next/link";
import { LIBRARY, useGuide } from "@/components/helper/helper";
import { useTheme } from "@/components/theme-provider";
import { guideColours } from "@/lib/theme";

/**
 * An empty screen: the guide, a plain line about why there's nothing here, and (when there is
 * one) the next step as a button. Used wherever a list has nothing in it yet.
 */
export function EmptyState({ title, children, action, compact = false }: {
  title: string;
  children?: React.ReactNode;
  action?: { label: string; href?: string; onClick?: () => void };
  compact?: boolean;
}) {
  const { site } = useTheme();
  const Guide = useGuide(site.guide_name || "Verse", guideColours(site));
  const button = "press inline-flex h-11 items-center rounded-full bg-accent px-5 text-body font-semibold text-on-accent";
  return (
    <div className={`glass arrive flex flex-col items-center rounded-card text-center ${compact ? "gap-2 p-6" : "gap-3 px-6 py-10"}`}>
      {site.helper_enabled && (
        <span aria-hidden="true" className="empty-guide">
          <Guide library={LIBRARY} state="calm" size={compact ? 56 : 76} />
        </span>
      )}
      <p className="text-headline font-semibold">{title}</p>
      {children && <p className="max-w-md text-body text-ink-2">{children}</p>}
      {action && (action.href ? (
        <Link href={action.href} className={`${button} mt-2`}>{action.label}</Link>
      ) : (
        <button type="button" onClick={action.onClick} className={`${button} mt-2`}>{action.label}</button>
      ))}
    </div>
  );
}
