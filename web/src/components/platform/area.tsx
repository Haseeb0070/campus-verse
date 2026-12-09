"use client";

import { useLayoutEffect } from "react";

/** Marks <html> as the platform area while one of its pages is open (platform.css gives it
 *  CampusVerse's own look), and takes the mark off when the visitor leaves for a campus page. */
export function PlatformArea({ children }: { children: React.ReactNode }) {
  useLayoutEffect(() => {
    document.documentElement.dataset.area = "platform";
    return () => {
      delete document.documentElement.dataset.area;
    };
  }, []);
  return <>{children}</>;
}
