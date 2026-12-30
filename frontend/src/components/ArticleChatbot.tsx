import { FormEvent, useState } from "react";
import {
  AlertTriangle,
  Bot,
  ExternalLink,
  Loader2,
  RotateCcw,
  Send,
  Sparkles,
} from "lucide-react";
import { newsApi } from "../api/client";
import type { Article, CitationItem } from "../types/news";

interface ChatTurn {
  id: string;
  role: "user" | "assistant";
  text: string;
  citations?: CitationItem[];
  insufficientEvidence?: boolean;
  limitations?: string | null;
}

const SUGGESTED_QUESTIONS = [
  "What is the main point of this article?",
  "What are the important findings?",
  "Explain this article in simple language.",
  "What are the possible implications?",
];

interface ArticleChatbotProps {
  article: Article;
  isAuthenticated?: boolean;
  onRequireSignIn?: () => void;
}

export function ArticleChatbot({
  article,
  isAuthenticated = true,
  onRequireSignIn,
}: ArticleChatbotProps) {
  const [question, setQuestion] = useState("");
  const [lastFailedQuestion, setLastFailedQuestion] = useState<string | null>(
    null
  );
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [isAsking, setIsAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const askQuestion = async (q: string, options?: { isRetry?: boolean }) => {
    const trimmed = q.trim();
    if (trimmed.length < 2 || isAsking) return;

    if (!isAuthenticated) {
      if (onRequireSignIn) {
        onRequireSignIn();
      } else {
        setError("Please sign in to ask grounded AI questions about articles.");
      }
      return;
    }

    if (!options?.isRetry) {
      const userTurn: ChatTurn = {
        id: `u-${Date.now()}`,
        role: "user",
        text: trimmed,
      };
      setTurns((prev) => [...prev, userTurn]);
      setQuestion("");
    }
    setError(null);
    setLastFailedQuestion(null);
    setIsAsking(true);

    try {
      const response = await newsApi.askArticle(article, trimmed);
      setTurns((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: "assistant",
          text: response.answer,
          citations: response.citations,
          insufficientEvidence: response.insufficientEvidence,
          limitations: response.limitations,
        },
      ]);
    } catch (err) {
      setLastFailedQuestion(trimmed);
      setError(
        err instanceof Error
          ? err.message
          : "Unable to get a response for this question."
      );
    } finally {
      setIsAsking(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await askQuestion(question);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white dark:border-slate-800 dark:bg-[#111827]">
      {/* Editorial AI Header */}
      <div className="flex items-center justify-between gap-3 border-b border-[#E5E7EB] bg-white px-4 py-3.5 dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1E3A8A] text-white dark:bg-[#2563EB]">
            <Bot className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-[#111827] dark:text-white">
              Ask This Article
            </h3>
            <p className="text-[11px] text-[#6B7280] dark:text-slate-400">
              Grounded Q&amp;A with source citations
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-md border border-[#1E3A8A]/20 bg-[#1E3A8A]/5 px-2 py-0.5 text-[10px] font-semibold text-[#1E3A8A] dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
          <Sparkles className="h-2.5 w-2.5" />
          AI Assistant
        </span>
      </div>

      {/* Conversation Thread */}
      <div className="flex-1 space-y-3.5 overflow-y-auto bg-[#F9FAFB] p-4 max-h-80 lg:max-h-[440px] dark:bg-[#0B1120]">
        {!isAuthenticated ? (
          <div className="pw-ai-surface rounded-lg border p-4 text-xs text-[#111827] dark:text-slate-200">
            <p className="font-semibold text-[#111827] dark:text-white">
              Sign in required for AI Q&amp;A
            </p>
            <p className="mt-1 leading-relaxed text-[#6B7280] dark:text-slate-300">
              Sign in to ask grounded Gemini questions backed strictly by this
              article&apos;s verified content.
            </p>
            {onRequireSignIn && (
              <button
                type="button"
                onClick={onRequireSignIn}
                className="mt-3 rounded-lg bg-[#1E3A8A] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#172554] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
              >
                Sign in to Ask AI
              </button>
            )}
          </div>
        ) : turns.length === 0 ? (
          <div className="space-y-3">
            <div className="rounded-lg border border-[#E5E7EB] bg-white p-3.5 text-xs leading-relaxed text-[#6B7280] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
              Ask a question grounded strictly in this article&apos;s available
              text, or choose a prompt below:
            </div>
            <div className="flex flex-col gap-2">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => askQuestion(q)}
                  disabled={isAsking}
                  className="rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2.5 text-left text-xs font-medium text-[#111827] transition-colors hover:border-[#1E3A8A]/40 hover:bg-[#1E3A8A]/5 hover:text-[#1E3A8A] disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-blue-500/50 dark:hover:bg-blue-950/30 dark:hover:text-blue-300"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn) => (
            <div
              key={turn.id}
              className={`rounded-xl px-4 py-3 text-xs leading-relaxed ${
                turn.role === "user"
                  ? "ml-8 rounded-br-sm bg-[#1E3A8A] text-white whitespace-pre-line dark:bg-[#2563EB]"
                  : "mr-4 rounded-bl-sm border border-[#E5E7EB] border-l-2 border-l-[#059669] bg-white text-[#111827] dark:border-slate-800 dark:border-l-emerald-500 dark:bg-slate-900 dark:text-slate-200"
              }`}
            >
              {turn.role === "assistant" && (
                <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#059669] dark:text-emerald-400">
                  <Bot className="h-3 w-3" />
                  PulseWire AI
                </div>
              )}
              {turn.insufficientEvidence && (
                <div className="mb-2 inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200">
                  <AlertTriangle className="h-3 w-3" />
                  Insufficient evidence in available text
                </div>
              )}
              <div className="whitespace-pre-line">{turn.text}</div>
              {turn.role === "assistant" &&
                turn.citations &&
                turn.citations.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#E5E7EB] pt-2 dark:border-slate-800">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-slate-400">
                      Source:
                    </span>
                    {turn.citations.map((c) => (
                      <a
                        key={`${turn.id}-${c.articleId}`}
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-[#E5E7EB] bg-[#F9FAFB] px-2 py-0.5 text-[10px] font-semibold text-[#1E3A8A] transition-colors hover:bg-[#1E3A8A]/5 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-300"
                      >
                        <span className="max-w-[200px] truncate">{c.title}</span>
                        <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                      </a>
                    ))}
                  </div>
                )}
            </div>
          ))
        )}

        {isAsking && (
          <div className="mr-4 flex items-center gap-2.5 rounded-xl border border-[#E5E7EB] bg-white px-4 py-3 text-xs font-medium text-[#6B7280] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1E3A8A] dark:text-blue-400" />
            Analyzing article with Gemini...
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-[#DC2626] dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            <span>{error}</span>
            {lastFailedQuestion && (
              <button
                type="button"
                onClick={() =>
                  void askQuestion(lastFailedQuestion, { isRetry: true })
                }
                disabled={isAsking}
                className="inline-flex shrink-0 items-center gap-1 font-semibold underline hover:opacity-80 disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" />
                Retry
              </button>
            )}
          </div>
        )}
      </div>

      {/* Input Area */}
      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-[#E5E7EB] bg-white p-3 dark:border-slate-800 dark:bg-[#111827]"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          disabled={!isAuthenticated || isAsking}
          placeholder={
            isAuthenticated
              ? "Ask about this story..."
              : "Sign in to ask about this story..."
          }
          className="flex-1 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2 text-xs text-[#111827] placeholder:text-[#6B7280] focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15 focus:outline-none disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:bg-slate-800"
        />
        <button
          type="submit"
          disabled={!isAuthenticated || isAsking || question.trim().length < 2}
          aria-label="Send question"
          className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#1E3A8A] text-white transition-colors hover:bg-[#172554] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
