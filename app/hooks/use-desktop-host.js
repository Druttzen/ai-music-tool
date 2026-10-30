"use client";

import { useEffect, useState } from "react";
import { isDesktopAddonHost } from "../lib/desktop-addon-host";

/**
 * Desktop host (Tauri / Electron) after mount only.
 * Always false on the first render so SSR HTML matches Studio hydration.
 */
export function useDesktopHost() {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => {
      setDesktop(isDesktopAddonHost());
    }, 0);
    return () => clearTimeout(timer);
  }, []);
  return desktop;
}
