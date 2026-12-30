import type { AppView, NewsCategory } from "../types/news";
import { CATEGORIES } from "./CategoryBar";

interface FooterProps {
  onSelectView: (view: AppView) => void;
  onSelectCategory: (category: NewsCategory) => void;
}

const SECTION_DESCRIPTIONS: Record<NewsCategory, string> = {
  Tech: "Technology Desk",
  Finance: "Finance & Markets",
  Global: "Global Affairs",
  Sports: "Sports Wire",
};

export function Footer({ onSelectView, onSelectCategory }: FooterProps) {
  return (
    <footer className="mt-14 border-t border-[#E5E7EB] bg-white text-[#6B7280] dark:border-slate-800 dark:bg-[#111827] dark:text-slate-400">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-8 md:grid-cols-12">
          <div className="md:col-span-5">
            <span className="font-editorial block text-xl font-bold tracking-tight text-[#111827] dark:text-white">
              PulseWire
            </span>
            <p className="mt-2 max-w-md text-xs leading-relaxed text-[#6B7280] dark:text-slate-400">
              Multi-source news aggregation paired with citation-grounded story
              briefings, semantic related coverage, and personalized reading
              desks.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3 md:col-span-7">
            <div>
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#111827] dark:text-slate-200">
                News Desks
              </h2>
              <ul className="mt-3 space-y-2 text-xs">
                {CATEGORIES.map((category) => (
                  <li key={category}>
                    <button
                      type="button"
                      onClick={() => onSelectCategory(category)}
                      className="text-[#6B7280] transition-colors hover:text-[#1E3A8A] dark:text-slate-400 dark:hover:text-white"
                    >
                      {SECTION_DESCRIPTIONS[category]}
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#111827] dark:text-slate-200">
                Explore
              </h2>
              <ul className="mt-3 space-y-2 text-xs">
                <li>
                  <button
                    type="button"
                    onClick={() => onSelectView("discover")}
                    className="text-[#6B7280] transition-colors hover:text-[#1E3A8A] dark:text-slate-400 dark:hover:text-white"
                  >
                    Home &amp; AI Search
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onSelectView("trending")}
                    className="text-[#6B7280] transition-colors hover:text-[#1E3A8A] dark:text-slate-400 dark:hover:text-white"
                  >
                    Trending Radar
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onSelectView("for-you")}
                    className="text-[#6B7280] transition-colors hover:text-[#1E3A8A] dark:text-slate-400 dark:hover:text-white"
                  >
                    Personalized Feed
                  </button>
                </li>
              </ul>
            </div>

            <div>
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[#111827] dark:text-slate-200">
                Workspace
              </h2>
              <ul className="mt-3 space-y-2 text-xs">
                <li>
                  <button
                    type="button"
                    onClick={() => onSelectView("bookmarks")}
                    className="text-[#6B7280] transition-colors hover:text-[#1E3A8A] dark:text-slate-400 dark:hover:text-white"
                  >
                    Saved Library
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onSelectView("history")}
                    className="text-[#6B7280] transition-colors hover:text-[#1E3A8A] dark:text-slate-400 dark:hover:text-white"
                  >
                    Activity Log
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => onSelectView("profile")}
                    className="text-[#6B7280] transition-colors hover:text-[#1E3A8A] dark:text-slate-400 dark:hover:text-white"
                  >
                    Account &amp; Preferences
                  </button>
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div className="mt-8 flex flex-col items-start justify-between gap-2 border-t border-[#E5E7EB] pt-5 text-[11px] text-[#6B7280] sm:flex-row sm:items-center dark:border-slate-800 dark:text-slate-500">
          <p>
            PulseWire Digital Edition — Aggregated headlines remain the property
            of their respective publishers.
          </p>
          <p>Verify complete reporting via original publisher links.</p>
        </div>
      </div>
    </footer>
  );
}
