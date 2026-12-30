import { useEffect } from "react";
import {
  Bookmark,
  Clock,
  Compass,
  Cpu,
  Globe,
  Landmark,
  Sparkles,
  TrendingUp,
  Trophy,
  X,
} from "lucide-react";
import type { AppView, HealthResponse, NewsCategory } from "../types/news";
import { CATEGORIES } from "./CategoryBar";
import { SidebarAccordion } from "./SidebarAccordion";
import { SidebarFooter } from "./SidebarFooter";
import { SidebarNavigationItem } from "./SidebarNavigationItem";

const CATEGORY_ICONS: Record<NewsCategory, typeof Cpu> = {
  Tech: Cpu,
  Finance: Landmark,
  Global: Globe,
  Sports: Trophy,
};

const CATEGORY_DOTS: Record<NewsCategory, string> = {
  Tech: "bg-[#1E3A8A] dark:bg-blue-400",
  Finance: "bg-[#059669]",
  Global: "bg-[#2563EB]",
  Sports: "bg-amber-500",
};

interface AppSidebarProps {
  activeView: AppView;
  activeCategory: NewsCategory;
  isDiscoveryActive: boolean;
  preferredCategories?: NewsCategory[];
  bookmarkCount: number;
  historyCount: number;
  isAuthenticated: boolean;
  health: HealthResponse | null;
  desktopCollapsed: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectView: (view: AppView) => void;
  onSelectCategory: (category: NewsCategory) => void;
}

export function AppSidebar({
  activeView,
  activeCategory,
  isDiscoveryActive,
  preferredCategories,
  bookmarkCount,
  historyCount,
  isAuthenticated,
  health,
  desktopCollapsed,
  mobileOpen,
  onCloseMobile,
  onSelectView,
  onSelectCategory,
}: AppSidebarProps) {
  useEffect(() => {
    if (!mobileOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onCloseMobile();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [mobileOpen, onCloseMobile]);

  const exploreItems: {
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

  const handleViewClick = (view: AppView) => {
    onSelectView(view);
    onCloseMobile();
  };

  const handleCategoryClick = (category: NewsCategory) => {
    onSelectCategory(category);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          aria-hidden="true"
          onClick={onCloseMobile}
          className="fixed inset-0 z-40 bg-[#111827]/50 backdrop-blur-[1px] transition-opacity lg:hidden"
        />
      )}

      <aside
        id="pulsewire-sidebar"
        aria-label="Primary sidebar navigation"
        className={`fixed inset-y-0 left-0 z-50 flex w-[256px] flex-col border-r border-[#E5E7EB] bg-white transition-[transform,width] duration-300 ease-in-out lg:sticky lg:top-16 lg:z-20 lg:h-[calc(100vh-4rem)] lg:shrink-0 lg:translate-x-0 dark:border-slate-800 dark:bg-[#111827] ${
          mobileOpen ? "translate-x-0 shadow-xl" : "-translate-x-full"
        } ${desktopCollapsed ? "lg:w-[68px]" : "lg:w-[252px]"}`}
      >
        {/* Mobile Drawer Header */}
        {mobileOpen && (
          <div className="flex h-16 items-center justify-between border-b border-[#E5E7EB] px-4 lg:hidden dark:border-slate-800">
            <span className="font-editorial text-lg font-bold text-[#111827] dark:text-white">
              PulseWire
            </span>
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label="Close navigation menu"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Scrollable Accordion Navigation */}
        <nav
          aria-label="Primary navigation"
          className="flex-1 overflow-y-auto px-2.5 py-3"
        >
          <SidebarAccordion title="Explore" collapsed={desktopCollapsed}>
            {exploreItems.map((item) => (
              <SidebarNavigationItem
                key={item.id}
                label={item.label}
                icon={item.icon}
                isActive={activeView === item.id}
                collapsed={desktopCollapsed}
                count={item.count}
                onClick={() => handleViewClick(item.id)}
              />
            ))}
          </SidebarAccordion>

          <SidebarAccordion title="News Desks" collapsed={desktopCollapsed}>
            {CATEGORIES.map((category) => {
              const isSelected =
                activeView === "discover" &&
                !isDiscoveryActive &&
                activeCategory === category;
              const isPreferred =
                preferredCategories?.includes(category) ?? false;

              return (
                <SidebarNavigationItem
                  key={category}
                  label={category}
                  icon={CATEGORY_ICONS[category]}
                  isActive={isSelected}
                  collapsed={desktopCollapsed}
                  accentDotClass={CATEGORY_DOTS[category]}
                  badgeText={isPreferred ? "Following" : undefined}
                  onClick={() => handleCategoryClick(category)}
                />
              );
            })}
          </SidebarAccordion>
        </nav>

        <SidebarFooter health={health} collapsed={desktopCollapsed} />
      </aside>
    </>
  );
}
