import { isTauriApp } from "./dsp-bridge";

export function isDesktopAddonHost() { return isTauriApp(); }
