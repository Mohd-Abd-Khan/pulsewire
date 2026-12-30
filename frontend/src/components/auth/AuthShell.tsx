import type { ReactNode } from "react";
import { Newspaper, ShieldCheck, Sparkles, TrendingUp } from "lucide-react";

interface AuthShellProps {
  children: ReactNode;
}

export function AuthShell({ children }: AuthShellProps) {
  return (
    <section className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 lg:py-12">
      <div className="grid grid-cols-1 overflow-hidden rounded-xl border border-[#E5E7EB] bg-white lg:grid-cols-12 dark:border-slate-800 dark:bg-[#111827]">
        {/* Left Editorial Brand Showcase */}
        <aside className="hidden flex-col justify-between bg-[#1E3A8A] p-8 text-white lg:col-span-5 lg:flex dark:bg-slate-900">
          <div>
            <div className="inline-flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-white/10 text-white">
                <Newspaper className="h-4.5 w-4.5" aria-hidden="true" />
              </span>
              <span className="font-editorial text-xl font-bold tracking-tight text-white">
                PulseWire
              </span>
            </div>

            <h2 className="font-editorial mt-8 text-2xl leading-snug font-bold text-white">
              Intelligent news reading with verified citations.
            </h2>
            <p className="mt-3 text-xs leading-relaxed text-blue-100/90 dark:text-slate-300">
              Sign in to unlock grounded story Q&amp;A, personalized For You
              rankings, cross-session bookmarks, and synced preferences.
            </p>
          </div>

          <ul className="mt-10 space-y-3.5 text-xs text-blue-50 dark:text-slate-200">
            <li className="flex items-start gap-2.5">
              <Sparkles
                className="mt-0.5 h-4 w-4 shrink-0 text-blue-200"
                aria-hidden="true"
              />
              <span>
                <strong className="font-semibold text-white">
                  Grounded AI summaries &amp; Q&amp;A
                </strong>{" "}
                with transparent source citations and safe refusals.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <TrendingUp
                className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300"
                aria-hidden="true"
              />
              <span>
                <strong className="font-semibold text-white">
                  Personalized briefings
                </strong>{" "}
                tailored to your followed sections and reading activity.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300"
                aria-hidden="true"
              />
              <span>
                <strong className="font-semibold text-white">
                  Session security
                </strong>{" "}
                via in-memory JWTs, rotating cookies, and PKCE Google OAuth.
              </span>
            </li>
          </ul>
        </aside>

        {/* Right Form Panel */}
        <div className="p-6 sm:p-10 lg:col-span-7">{children}</div>
      </div>
    </section>
  );
}
