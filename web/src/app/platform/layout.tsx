import type { Metadata } from "next";
import "./platform.css";
import { PlatformArea } from "@/components/platform/area";

export const metadata: Metadata = {
  title: "CampusVerse Platform",
  description: "Where CampusVerse itself is run: campuses, their requests and their limits.",
  robots: { index: false, follow: false },
};

/**
 * The platform area: where whoever runs CampusVerse looks after every campus. It is separate
 * from the campuses' own app: its own address (/platform), its own sign-in, its own navigation
 * and CampusVerse's own neutral look instead of a campus's theme (platform.css).
 */
export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {/* Before the first paint, so the page never flashes in a campus's colours. */}
      <script dangerouslySetInnerHTML={{ __html: 'document.documentElement.dataset.area="platform"' }} />
      <PlatformArea>{children}</PlatformArea>
    </>
  );
}
