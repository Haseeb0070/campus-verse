import { AppShell } from "@/components/app-shell";
import { TourProvider } from "@/components/tour/tour";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <TourProvider>
      <AppShell>{children}</AppShell>
    </TourProvider>
  );
}
