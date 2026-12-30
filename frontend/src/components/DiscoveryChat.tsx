import { FormEvent, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  RotateCcw,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import type { DiscoverChatResponse } from "../types/news";

const SUGGESTED_CHIPS = [
  { label: "AI News", query: "AI News" },
  { label: "Markets", query: "Markets" },
  { label: "Tech", query: "Tech" },
  { label: "Sports", query: "Sports" },
];

interface DiscoveryChatProps {
  onDiscover: (query: string) => Promise<void>;
  onClear: () => void;
  isSearching: boolean;
  activeResult: DiscoverChatResponse | null;
  error: string | null;
}

export function DiscoveryChat({
  onDiscover,
  onClear,
  isSearching,
  activeResult,
  error,
}: DiscoveryChatProps) {
  const [query, setQuery] = useState("");
  const [lastSubmittedQuery, setLastSubmittedQuery] = useState("");

  const runSearch = async (targetQuery: string) => {
    const trimmed = targetQuery.trim();
    if (trimmed.length < 2 || isSearching) return;
    setLastSubmittedQuery(trimmed);
    await onDiscover(trimmed);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await runSearch(query);
  };

  const handleChipClick = async (chipQuery: string) => {
    if (isSearching) return;
    setQuery(chipQuery);
    await runSearch(chipQuery);
  };

  const answerText = activeResult?.answer || activeResult?.explanation || "";

  return (
    <section
      aria-label="Ask PulseWire"
      className="rounded-xl border border-[#E5E7EB] bg-white p-4 sm:p-5 dark:border-slate-800 dark:bg-[#111827]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles
            className="h-4 w-4 text-[#1E3A8A] dark:text-blue-400"
            aria-hidden="true"
          />
          <h2 className="font-editorial text-lg font-bold tracking-tight text-[#111827] sm:text-xl dark:text-white">
            Ask PulseWire
          </h2>
        </div>

        {activeResult && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              onClear();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1 text-xs font-medium text-[#6B7280] transition-colors hover:bg-[#F3F4F6] hover:text-[#111827] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Clear search
          </button>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:rounded-lg sm:border sm:border-[#E5E7EB] sm:bg-[#F9FAFB] sm:p-1 sm:focus-within:border-[#1E3A8A] sm:focus-within:bg-white sm:focus-within:ring-2 sm:focus-within:ring-[#1E3A8A]/15 dark:sm:border-slate-700 dark:sm:bg-slate-900 dark:sm:focus-within:border-[#2563EB] dark:sm:focus-within:bg-slate-900"
      >
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#6B7280] dark:text-slate-400"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={isSearching}
            placeholder="Ask anything about today's news..."
            aria-label="Ask anything about today's news"
            className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] py-2 pr-3 pl-9 text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15 focus:outline-none disabled:opacity-60 sm:border-0 sm:bg-transparent sm:py-1.5 sm:focus:ring-0 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:placeholder:text-slate-400 dark:sm:bg-transparent"
          />
        </div>

        <button
          type="submit"
          disabled={isSearching || query.trim().length < 2}
          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#1E3A8A] px-4 py-2 text-xs font-semibold text-white transition-colors duration-200 hover:bg-[#172554] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] disabled:cursor-not-allowed disabled:opacity-50 sm:py-2 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] dark:focus-visible:outline-[#2563EB]"
        >
          {isSearching ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Discovering...</span>
            </>
          ) : (
            <span>Discover</span>
          )}
        </button>
      </form>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {SUGGESTED_CHIPS.map((chip) => (
          <button
            key={chip.label}
            type="button"
            onClick={() => handleChipClick(chip.query)}
            disabled={isSearching}
            className="rounded-md border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-1 text-xs font-medium text-[#6B7280] transition-colors duration-150 hover:border-[#1E3A8A]/35 hover:bg-[#1E3A8A]/5 hover:text-[#1E3A8A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:border-[#2563EB]/50 dark:hover:bg-[#2563EB]/15 dark:hover:text-blue-300"
          >
            {chip.label}
          </button>
        ))}
      </div>

      {activeResult && (
        <div className="pw-ai-surface mt-4 space-y-3 rounded-lg border p-4 text-xs text-[#111827] dark:text-slate-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#111827] dark:text-white">
              {activeResult.insufficientEvidence ? (
                <>
                  <AlertTriangle
                    className="h-4 w-4 text-amber-600 dark:text-amber-400"
                    aria-hidden="true"
                  />
                  Insufficient indexed coverage
                </>
              ) : (
                <>
                  <Sparkles
                    className="h-3.5 w-3.5 text-[#1E3A8A] dark:text-blue-400"
                    aria-hidden="true"
                  />
                  Briefing Synthesis ({activeResult.articles.length} source
                  {activeResult.articles.length === 1 ? "" : "s"})
                </>
              )}
            </span>
            {activeResult.interpretedCategory && (
              <span className="rounded-md border border-[#059669]/25 bg-[#059669]/10 px-2 py-0.5 text-[11px] font-semibold text-[#059669] dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                Topic: {activeResult.interpretedCategory}
              </span>
            )}
          </div>

          <p className="text-sm leading-relaxed whitespace-pre-line text-[#111827] dark:text-slate-200">
            {answerText}
          </p>

          {activeResult.citations && activeResult.citations.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-[#E5E7EB] pt-2.5 dark:border-slate-800">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-slate-400">
                Sources:
              </span>
              {activeResult.citations.map((citation) => (
                <a
                  key={citation.articleId}
                  href={citation.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1E3A8A] transition-colors hover:border-[#1E3A8A]/40 hover:bg-[#1E3A8A]/5 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-300 dark:hover:border-blue-500/40"
                >
                  <span className="max-w-[260px] truncate">
                    {citation.title} · {citation.source}
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-[#DC2626] dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
        >
          <span>{error}</span>
          {lastSubmittedQuery && (
            <button
              type="button"
              onClick={() => void runSearch(lastSubmittedQuery)}
              disabled={isSearching}
              className="inline-flex shrink-0 items-center gap-1 font-semibold underline hover:opacity-80 disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Retry
            </button>
          )}
        </div>
      )}
    </section>
  );
}
