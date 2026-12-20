import type { ThemePreference } from "../types/auth";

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
