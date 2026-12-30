import {
  LogIn,
  LogOut,
  PanelLeft,
  User as UserIcon,
  UserPlus,
} from "lucide-react";
import type { AuthStatus } from "../context/AuthContext";
import type { PublicUser } from "../types/auth";
import type { AppView } from "../types/news";
import { ThemeToggle } from "./ThemeToggle";

interface HeaderProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  onToggleSidebar: () => void;
  sidebarOpen: boolean;
  effectiveTheme: "light" | "dark";
  onToggleTheme: () => void;
  user: PublicUser | null;
  isAuthenticated: boolean;
  authStatus: AuthStatus;
  onLogout: () => void;
}

export function Header({
  activeView,
  onSelectView,
  onToggleSidebar,
  sidebarOpen,
  effectiveTheme,
  onToggleTheme,
  user,
  isAuthenticated,
  authStatus,
  onLogout,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-40 h-16 border-b border-[#E5E7EB] bg-white dark:border-slate-800 dark:bg-[#111827]">
      <div className="flex h-full items-center justify-between gap-3 px-4 sm:px-6">
        {/* Left: Sidebar Toggle + Masthead Logo */}
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label="Toggle navigation sidebar"
            aria-expanded={sidebarOpen}
            aria-controls="pulsewire-sidebar"
            title="Toggle sidebar"
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111827] transition-colors duration-200 hover:bg-[#F3F4F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:focus-visible:outline-[#2563EB]"
          >
            <PanelLeft className="h-4.5 w-4.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => onSelectView("discover")}
            className="group flex min-w-0 items-center gap-2.5 text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#1E3A8A] dark:focus-visible:outline-[#2563EB]"
          >
            <span
              aria-hidden="true"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1E3A8A] text-white transition-colors duration-200 group-hover:bg-[#172554] dark:bg-[#2563EB] dark:group-hover:bg-[#1D4ED8]"
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                className="h-4.5 w-4.5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M4 6h10" />
                <path d="M4 12h16" />
                <path d="M4 18h7" />
                <circle cx="18" cy="6" r="2" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <span className="font-editorial truncate text-xl font-bold tracking-tight text-[#111827] sm:text-2xl dark:text-white">
              PulseWire
            </span>
          </button>
        </div>

        {/* Right: Theme Toggle + User Profile / Auth Actions */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-2.5">
          <ThemeToggle
            effectiveTheme={effectiveTheme}
            onToggle={onToggleTheme}
          />

          {authStatus === "initializing" ? (
            <span className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-1.5 text-xs font-medium text-[#6B7280] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
              Checking session...
            </span>
          ) : isAuthenticated && user ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectView("profile")}
                aria-label={`Profile settings for ${user.name}`}
                className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] sm:px-3 dark:focus-visible:outline-[#2563EB] ${
                  activeView === "profile"
                    ? "border-[#1E3A8A] bg-[#1E3A8A] text-white dark:border-[#2563EB] dark:bg-[#2563EB]"
                    : "border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#F3F4F6] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                }`}
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt=""
                    className="h-5 w-5 shrink-0 rounded-full object-cover"
                  />
                ) : (
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                      activeView === "profile"
                        ? "bg-white/15 text-white"
                        : "bg-[#1E3A8A]/10 text-[#1E3A8A] dark:bg-[#2563EB]/20 dark:text-blue-300"
                    }`}
                  >
                    <UserIcon className="h-3 w-3" aria-hidden="true" />
                  </span>
                )}
                <span className="max-w-[96px] truncate sm:max-w-[160px]">
                  {user.name}
                </span>
              </button>

              <button
                type="button"
                onClick={onLogout}
                aria-label="Sign out"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs font-semibold text-[#6B7280] transition-colors duration-200 hover:border-red-200 hover:bg-red-50 hover:text-[#DC2626] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] sm:px-3 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-red-900/60 dark:hover:bg-red-950/30 dark:hover:text-red-400 dark:focus-visible:outline-[#2563EB]"
              >
                <LogOut className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectView("login")}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] dark:focus-visible:outline-[#2563EB] ${
                  activeView === "login"
                    ? "border-[#1E3A8A] bg-[#1E3A8A] text-white dark:border-[#2563EB] dark:bg-[#2563EB]"
                    : "border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#F3F4F6] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                <LogIn className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign in</span>
              </button>

              <button
                type="button"
                onClick={() => onSelectView("signup")}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#1E3A8A] px-3.5 text-xs font-semibold text-white transition-colors duration-200 hover:bg-[#172554] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] dark:focus-visible:outline-[#2563EB]"
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sign up</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
