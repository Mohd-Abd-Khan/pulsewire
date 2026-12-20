import { FormEvent, useState } from "react";
import { AlertTriangle, Bot, ExternalLink, Loader2, RotateCcw, Send } from "lucide-react";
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
    <div className="flex h-full flex-col rounded-xl border border-stone-200 bg-stone-50/70">
      <div className="flex items-center justify-between gap-2 border-b border-stone-200 bg-white px-4 py-3 rounded-t-xl">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
            <Bot className="h-4 w-4" />
          </span>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Ask This Article
            </h3>
            <p className="text-[11px] text-slate-500">
              Gemini context-grounded Q&amp;A with source citations
            </p>
          </div>
        </div>
      </div>

      <div className="flex-1 space-y-3 overflow-y-auto p-4 max-h-72 lg:max-h-96">
        {!isAuthenticated ? (
          <div className="rounded-xl border border-indigo-100 bg-white p-3.5 text-xs text-slate-700">
            <p className="font-semibold text-slate-900">
              Sign in required for AI Q&amp;A
            </p>
            <p className="mt-1 text-slate-600">
              Sign in to ask grounded Gemini questions backed strictly by this
              article&apos;s verified content.
            </p>
            {onRequireSignIn && (
              <button
                type="button"
                onClick={onRequireSignIn}
                className="mt-2.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
              >
                Sign in to Ask AI
              </button>
            )}
          </div>
        ) : turns.length === 0 ? (
          <div className="space-y-2.5">
            <p className="text-xs leading-relaxed text-slate-600">
              Ask a question grounded strictly in this article&apos;s available
              text, or choose a prompt below:
            </p>
            <div className="flex flex-col gap-1.5">
              {SUGGESTED_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => askQuestion(q)}
                  disabled={isAsking}
                  className="rounded-lg border border-stone-200 bg-white px-3 py-2 text-left text-xs font-medium text-slate-700 transition-colors hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-900 disabled:opacity-50"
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
              className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                turn.role === "user"
                  ? "ml-6 bg-slate-900 text-white whitespace-pre-line"
                  : "mr-4 border border-stone-200 bg-white text-slate-700"
              }`}
            >
              {turn.insufficientEvidence && (
                <div className="mb-1.5 inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200">
                  <AlertTriangle className="h-3 w-3" />
                  Insufficient evidence in available text
                </div>
              )}
              <div className="whitespace-pre-line">{turn.text}</div>
              {turn.role === "assistant" &&
                turn.citations &&
                turn.citations.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-stone-100 pt-2">
                    <span className="text-[10px] font-semibold text-slate-500">
                      Source:
                    </span>
                    {turn.citations.map((c) => (
                      <a
                        key={`${turn.id}-${c.articleId}`}
                        href={c.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded bg-indigo-50 px-2 py-0.5 text-[10px] font-medium text-indigo-700 hover:bg-indigo-100"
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
          <div className="mr-4 flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-3.5 py-2.5 text-xs text-slate-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
            Analyzing article with Gemini...
          </div>
        )}

        {error && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <span>{error}</span>
            {lastFailedQuestion && (
              <button
                type="button"
                onClick={() =>
                  void askQuestion(lastFailedQuestion, { isRetry: true })
                }
                disabled={isAsking}
                className="inline-flex shrink-0 items-center gap-1 font-semibold underline hover:text-rose-900 disabled:opacity-50"
              >
                <RotateCcw className="h-3 w-3" />
                Retry
              </button>
            )}
          </div>
        )}
      </div>

      <form
        onSubmit={handleSubmit}
        className="flex items-center gap-2 border-t border-stone-200 bg-white p-3 rounded-b-xl"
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
          className="flex-1 rounded-lg border border-stone-300 bg-stone-50 px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none disabled:opacity-60"
        />
        <button
          type="submit"
          disabled={!isAuthenticated || isAsking || question.trim().length < 2}
          aria-label="Send question"
          className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </div>
  );
}
