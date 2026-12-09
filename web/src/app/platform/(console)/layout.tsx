import { PlatformShell } from "@/components/platform/shell";

/** Every platform page behind sign-in: the platform's own frame, for platform owners only. */
export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return <PlatformShell>{children}</PlatformShell>;
}
