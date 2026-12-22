import {
  Bookmark,
  Clock,
  Compass,
  LogIn,
  LogOut,
  Newspaper,
  Sparkles,
  TrendingUp,
  User as UserIcon,
  UserPlus,
} from "lucide-react";
import type { AuthStatus } from "../context/AuthContext";
import type { PublicUser } from "../types/auth";
import type { AppView, HealthResponse } from "../types/news";

interface HeaderProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  bookmarkCount: number;
  historyCount: number;
  health: HealthResponse | null;
  user: PublicUser | null;
  isAuthenticated: boolean;
  authStatus: AuthStatus;
  onLogout: () => void;
}

export function Header({
  activeView,
  onSelectView,
  bookmarkCount,
  historyCount,
  health,
  user,
  isAuthenticated,
  authStatus,
  onLogout,
}: HeaderProps) {
  const navItems: {
    id: AppView;
    label: string;
    icon: typeof Compass;
    count?: number;
  }[] = [
    { id: "discover", label: "Discover", icon: Compass },
    { id: "trending", label: "Trending", icon: TrendingUp },
    { id: "for-you", label: "For You", icon: Sparkles },
    {
      id: "bookmarks",
      label: "Bookmarks",
      icon: Bookmark,
      count: isAuthenticated ? bookmarkCount : undefined,
    },
    {
      id: "history",
      label: "Reading History",
      icon: Clock,
      count: isAuthenticated ? historyCount : undefined,
    },
  ];

  const dbConnected = health?.database?.status === "connected";
  const hasNewsProviderField = Boolean(health?.newsProvider);
  const providerReady = hasNewsProviderField
    ? health?.newsProvider?.status === "configured"
    : health?.status === "ok";
  const aiStatus = health?.aiService;
  const aiReady = aiStatus?.status === "ok";

  return (
    <header className="border-b border-stone-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={() => onSelectView("discover")}
          className="flex items-center gap-3 text-left focus:outline-none"
        >
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white shadow-sm dark:bg-indigo-600">
            <Newspaper className="h-5 w-5" />
          </span>
          <div>
            <span className="font-editorial block text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              PulseWire
            </span>
            <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">
              Editorial News Aggregator
            </span>
          </div>
        </button>

        <nav
          aria-label="Primary navigation"
          className="flex flex-wrap items-center gap-1 rounded-xl border border-stone-200 bg-stone-100/80 p-1 dark:border-slate-800 dark:bg-slate-800/80"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? "page" : undefined}
                onClick={() => onSelectView(item.id)}
                className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span>{item.label}</span>
                {typeof item.count === "number" && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-xs font-semibold ${
                      isActive
                        ? "bg-slate-900 text-white dark:bg-indigo-500"
                        : "bg-stone-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-3">
          {health && (
            <div className="hidden items-center gap-2 text-xs text-slate-500 xl:flex">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${
                  providerReady
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "border-amber-200 bg-amber-50 text-amber-700"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    providerReady ? "bg-emerald-500" : "bg-amber-500"
                  }`}
                />
                {hasNewsProviderField
                  ? providerReady
                    ? `Feed: ${health.newsProvider?.provider?.toUpperCase()}`
                    : "API Key Needed"
                  : "API Ready"}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${
                  dbConnected
                    ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                    : "border-rose-200 bg-rose-50 text-rose-700"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    dbConnected ? "bg-emerald-500" : "bg-rose-500"
                  }`}
                />
                {dbConnected ? "MongoDB Connected" : "MongoDB Offline"}
              </span>
              {aiStatus && (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium ${
                    aiReady
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                      : aiStatus.status === "unconfigured"
                        ? "border-amber-200 bg-amber-50 text-amber-700"
                        : "border-rose-200 bg-rose-50 text-rose-700"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      aiReady
                        ? "bg-emerald-500"
                        : aiStatus.status === "unconfigured"
                          ? "bg-amber-500"
                          : "bg-rose-500"
                    }`}
                  />
                  {aiReady
                    ? "AI Ready"
                    : aiStatus.status === "unconfigured"
                      ? "AI Setup Needed"
                      : "AI Offline"}
                </span>
              )}
            </div>
          )}

          {authStatus === "initializing" ? (
            <span className="rounded-xl border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
              Checking session...
            </span>
          ) : isAuthenticated && user ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectView("profile")}
                aria-label={`Profile settings for ${user.name}`}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeView === "profile"
                    ? "border-slate-900 bg-slate-900 text-white dark:border-indigo-500 dark:bg-indigo-600"
                    : "border-stone-200 bg-white text-slate-800 hover:bg-stone-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:hover:bg-slate-700"
                }`}
              >
                <UserIcon className="h-3.5 w-3.5" />
                <span className="max-w-[130px] truncate">{user.name}</span>
              </button>
              <button
                type="button"
                onClick={onLogout}
                aria-label="Sign out"
                className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-stone-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sign out</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onSelectView("login")}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeView === "login"
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-stone-200 bg-white text-slate-700 hover:bg-stone-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                <LogIn className="h-3.5 w-3.5" />
                <span>Sign in</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectView("signup")}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>Sign up</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
