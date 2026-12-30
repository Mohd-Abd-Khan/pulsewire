import type { NewsCategory } from "../types/news";

export const CATEGORIES: NewsCategory[] = ["Tech", "Finance", "Global", "Sports"];

const CATEGORY_DOTS: Record<NewsCategory, string> = {
  Tech: "bg-[#4F46E5]",
  Finance: "bg-[#0D9488]",
  Global: "bg-[#111827] dark:bg-slate-300",
  Sports: "bg-amber-500",
};

interface CategoryBarProps {
  activeCategory: NewsCategory;
  onSelectCategory: (category: NewsCategory) => void;
  isDiscoveryActive: boolean;
  onResetDiscovery: () => void;
  preferredCategories?: NewsCategory[];
}

export function CategoryBar({
  activeCategory,
  onSelectCategory,
  isDiscoveryActive,
  onResetDiscovery,
  preferredCategories,
}: CategoryBarProps) {
  return (
    <div className="sticky top-0 z-30 border-b border-[#E5E7EB] bg-[#F7F8FA]/95 backdrop-blur-md dark:border-slate-800 dark:bg-[#0B1120]/95">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 overflow-x-auto px-4 py-2.5 sm:px-6 lg:px-8">
        <div className="flex items-center gap-2">
          <span className="mr-1 hidden text-[11px] font-semibold uppercase tracking-widest text-[#64748B] sm:inline dark:text-slate-400">
            News Desks
          </span>
          {CATEGORIES.map((category) => {
            const isSelected = !isDiscoveryActive && activeCategory === category;
            const isPreferred = preferredCategories?.includes(category) ?? false;
            return (
              <button
                key={category}
                type="button"
                onClick={() => onSelectCategory(category)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-full px-4 py-1.5 text-xs font-semibold transition-all duration-150 sm:text-sm ${
                  isSelected
                    ? "bg-[#111827] text-white shadow-xs dark:bg-[#4F46E5]"
                    : "border border-[#E5E7EB] bg-white text-[#172033] hover:border-slate-300 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    isSelected ? "bg-[#0D9488]" : CATEGORY_DOTS[category]
                  }`}
                />
                <span>{category}</span>
                {isPreferred && !isSelected && (
                  <span
                    title="Followed desk"
                    className="rounded bg-[#4F46E5]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#4F46E5] dark:bg-[#4F46E5]/25 dark:text-[#A5B4FC]"
                  >
                    Following
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {isDiscoveryActive ? (
          <button
            type="button"
            onClick={onResetDiscovery}
            className="shrink-0 rounded-lg border border-[#4F46E5]/30 bg-[#4F46E5]/10 px-3 py-1 text-xs font-semibold text-[#4F46E5] transition-colors hover:bg-[#4F46E5]/15 dark:text-[#A5B4FC]"
          >
            Back to {activeCategory} feed
          </button>
        ) : (
          <span className="hidden shrink-0 text-xs font-medium text-[#64748B] md:inline dark:text-slate-400">
            Live multi-provider wire
          </span>
        )}
      </div>
    </div>
  );
}
