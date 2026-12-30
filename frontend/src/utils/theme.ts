import type { ThemePreference } from "../types/auth";

export const THEME_STORAGE_KEY = "pulsewire_theme_override";

export function readStoredThemeOverride(): "light" | "dark" | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return raw === "light" || raw === "dark" ? raw : null;
  } catch {
    return null;
  }
}

export function writeStoredThemeOverride(mode: "light" | "dark" | null): void {
  if (typeof window === "undefined") return;
  try {
    if (mode === null) {
      window.localStorage.removeItem(THEME_STORAGE_KEY);
    } else {
      window.localStorage.setItem(THEME_STORAGE_KEY, mode);
    }
  } catch {
    // Ignore storage quota or restricted context errors
  }
}

export function resolveEffectiveTheme(
  preference: ThemePreference = "system"
): "light" | "dark" {
  if (preference === "dark") return "dark";
  if (preference === "light") return "light";
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return "dark";
  }
  return "light";
}

export function applyThemePreference(
  preference: ThemePreference = "system"
): "light" | "dark" {
  const effective = resolveEffectiveTheme(preference);
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", effective === "dark");
    document.documentElement.dataset.theme = effective;
  }
  return effective;
}
