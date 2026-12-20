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

const SAMPLE_PROMPTS = [
  "Find recent artificial intelligence news",
  "Show me global financial market updates",
  "Find technology developments",
  "Latest international sports headlines",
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

  const handleChipClick = async (prompt: string) => {
    if (isSearching) return;
    setQuery(prompt);
    await runSearch(prompt);
  };

  const answerText = activeResult?.answer || activeResult?.explanation || "";

  return (
    <section className="rounded-2xl border border-stone-200 bg-white p-4 shadow-xs sm:p-5 dark:border-slate-800 dark:bg-slate-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Conversational News Discovery
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ask in natural language — Gemini RAG retrieves relevant stories
              and grounds answers with citations.
            </p>
          </div>
        </div>
        {activeResult && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              onClear();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-stone-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <X className="h-3.5 w-3.5" />
            Clear search
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={isSearching}
            placeholder='Try "Find recent artificial intelligence news" or "Show me global financial market updates"'
            className="w-full rounded-xl border border-stone-300 bg-stone-50/70 py-2.5 pr-4 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:ring-2 focus:ring-indigo-100 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          />
        </div>
        <button
          type="submit"
          disabled={isSearching || query.trim().length < 2}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-indigo-600 dark:hover:bg-indigo-500"
        >
          {isSearching ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Discovering...
            </>
          ) : (
            "Discover"
          )}
        </button>
      </form>

      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-medium text-slate-400">Try:</span>
        {SAMPLE_PROMPTS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => handleChipClick(prompt)}
            disabled={isSearching}
            className="rounded-full border border-stone-200 bg-stone-50 px-2.5 py-1 text-xs text-slate-600 transition-colors hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-800 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
          >
            {prompt}
          </button>
        ))}
      </div>

      {activeResult && (
        <div className="mt-3 space-y-2.5 rounded-xl border border-indigo-100 bg-indigo-50/60 px-3.5 py-3 text-xs text-indigo-950 dark:border-indigo-900/50 dark:bg-indigo-950/30 dark:text-indigo-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-indigo-900 dark:text-indigo-200">
              {activeResult.insufficientEvidence ? (
                <>
                  <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                  Insufficient indexed coverage
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                  RAG Synthesis ({activeResult.articles.length} source
                  {activeResult.articles.length === 1 ? "" : "s"})
                </>
              )}
            </span>
            {activeResult.interpretedCategory && (
              <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-semibold text-indigo-700 ring-1 ring-indigo-200/70">
                Topic: {activeResult.interpretedCategory}
              </span>
            )}
          </div>

          <p className="leading-relaxed whitespace-pre-line text-slate-800 dark:text-slate-200">
            {answerText}
          </p>

          {activeResult.citations && activeResult.citations.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-indigo-100/80 pt-2 dark:border-indigo-900/40">
              <span className="text-[11px] font-semibold text-indigo-900 dark:text-indigo-300">
                Sources:
              </span>
              {activeResult.citations.map((citation) => (
                <a
                  key={citation.articleId}
                  href={citation.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-200/80 bg-white px-2.5 py-1 text-[11px] font-medium text-indigo-800 hover:bg-indigo-50"
                >
                  <span className="max-w-[240px] truncate">
                    {citation.title} · {citation.source}
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs text-rose-700">
          <span>{error}</span>
          {lastSubmittedQuery && (
            <button
              type="button"
              onClick={() => void runSearch(lastSubmittedQuery)}
              disabled={isSearching}
              className="inline-flex shrink-0 items-center gap-1 font-semibold underline hover:text-rose-900 disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" />
              Retry
            </button>
          )}
        </div>
      )}
    </section>
  );
}
