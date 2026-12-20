import type { NewsCategory } from "../types/news";

export const CATEGORIES: NewsCategory[] = ["Tech", "Finance", "Global", "Sports"];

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
    <div className="sticky top-0 z-30 border-b border-stone-200 bg-white/95 backdrop-blur-sm dark:border-slate-800 dark:bg-slate-900/95">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 overflow-x-auto px-4 py-3 sm:px-6 lg:px-8">
        <div className="flex items-center gap-2">
          <span className="mr-1 hidden text-xs font-semibold uppercase tracking-wider text-slate-400 sm:inline">
            Sections
          </span>
          {CATEGORIES.map((category) => {
            const isSelected = !isDiscoveryActive && activeCategory === category;
            const isPreferred = preferredCategories?.includes(category) ?? false;
            return (
              <button
                key={category}
                type="button"
                onClick={() => onSelectCategory(category)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-4 py-1.5 text-sm font-medium transition-colors ${
                  isSelected
                    ? "bg-slate-900 text-white shadow-xs dark:bg-indigo-600"
                    : "border border-stone-200 bg-stone-50 text-slate-700 hover:border-stone-300 hover:bg-stone-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                }`}
              >
                <span>{category}</span>
                {isPreferred && !isSelected && (
                  <span
                    title="Preferred section"
                    className="h-1.5 w-1.5 rounded-full bg-indigo-500"
                  />
                )}
              </button>
            );
          })}
        </div>

        {isDiscoveryActive && (
          <button
            type="button"
            onClick={onResetDiscovery}
            className="shrink-0 text-xs font-medium text-indigo-700 hover:text-indigo-900 hover:underline dark:text-indigo-400"
          >
            Back to {activeCategory} feed
          </button>
        )}
      </div>
    </div>
  );
}
