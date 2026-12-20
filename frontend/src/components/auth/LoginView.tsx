import { useState } from "react";
import { AlertCircle, ArrowRight, Loader2, LogIn } from "lucide-react";
import { ApiError } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import {
  normalizeEmailInput,
  validateEmail,
} from "../../utils/authValidation";
import { GoogleSignInButton } from "./GoogleSignInButton";

interface LoginViewProps {
  onSuccess: () => void;
  onNavigateSignup: () => void;
  onNavigateVerifyEmail: (email: string) => void;
  redirectReason?: string | null;
}

export function LoginView({
  onSuccess,
  onNavigateSignup,
  onNavigateVerifyEmail,
  redirectReason,
}: LoginViewProps) {
  const { login, startGoogleSignIn, setPendingVerificationEmail } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setUnverifiedEmail(null);

    const normalizedEmail = normalizeEmailInput(email);
    const emailErr = validateEmail(normalizedEmail);
    if (emailErr) {
      setError(emailErr);
      return;
    }
    if (!password) {
      setError("Please enter your password.");
      return;
    }

    setSubmitting(true);
    try {
      await login(normalizedEmail, password);
      onSuccess();
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setPendingVerificationEmail(normalizedEmail);
        setUnverifiedEmail(normalizedEmail);
        setError(err.message);
      } else if (err instanceof ApiError && err.status === 401) {
        setError(
          `${err.message} If you created this account with Google, use "Continue with Google" below.`
        );
      } else {
        setError(
          err instanceof Error
            ? err.message
            : "Unable to sign in right now. Please try again."
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="mx-auto w-full max-w-md px-4 py-10 sm:px-6">
      <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xs sm:p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-6">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white dark:bg-indigo-600">
            <LogIn className="h-5 w-5" />
          </div>
          <h1 className="font-editorial text-2xl font-bold text-slate-900 dark:text-slate-100">
            Sign in to PulseWire
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Access your saved bookmarks, reading history, and personalized preferences.
          </p>
        </div>

        {redirectReason && !error && (
          <div className="mb-4 rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 py-2.5 text-xs font-medium text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-200">
            {redirectReason}
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              <div>
                <p>{error}</p>
                {unverifiedEmail && (
                  <button
                    type="button"
                    onClick={() => onNavigateVerifyEmail(unverifiedEmail)}
                    className="mt-2 inline-flex items-center gap-1 font-semibold text-rose-800 underline hover:text-rose-950 dark:text-rose-200"
                  >
                    Verify {unverifiedEmail} now
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="space-y-4">
          <GoogleSignInButton
            onClick={() => startGoogleSignIn("/")}
            disabled={submitting}
          />

          <div className="relative flex items-center py-1">
            <div className="grow border-t border-stone-200 dark:border-slate-700" />
            <span className="mx-3 shrink text-xs font-medium uppercase tracking-wider text-slate-400">
              or with email
            </span>
            <div className="grow border-t border-stone-200 dark:border-slate-700" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4" noValidate>
            <div>
              <label
                htmlFor="login-email"
                className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Email address
              </label>
              <input
                id="login-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-indigo-500"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Password
              </label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-indigo-500"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-indigo-600 dark:hover:bg-indigo-500"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
              <span>{submitting ? "Signing in..." : "Sign in"}</span>
            </button>
          </form>
        </div>

        <p className="mt-6 text-center text-xs text-slate-500 dark:text-slate-400">
          Don&apos;t have an account?{" "}
          <button
            type="button"
            onClick={onNavigateSignup}
            className="font-semibold text-slate-900 underline hover:text-indigo-700 dark:text-slate-100 dark:hover:text-indigo-400"
          >
            Create an account
          </button>
        </p>
      </div>
    </section>
  );
}
