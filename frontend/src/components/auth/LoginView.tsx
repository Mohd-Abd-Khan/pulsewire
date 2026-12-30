import { useState } from "react";
import { AlertCircle, ArrowRight, Loader2, LogIn } from "lucide-react";
import { ApiError } from "../../api/client";
import { useAuth } from "../../context/AuthContext";
import {
  normalizeEmailInput,
  validateEmail,
} from "../../utils/authValidation";
import { AuthShell } from "./AuthShell";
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
    <AuthShell>
      <div className="mb-6">
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-[#1E3A8A]/10 text-[#1E3A8A] dark:bg-blue-500/20 dark:text-blue-300">
          <LogIn className="h-5 w-5" />
        </div>
        <h1 className="font-editorial text-2xl font-bold text-[#111827] sm:text-3xl dark:text-white">
          Sign in to PulseWire
        </h1>
        <p className="mt-1.5 text-sm text-[#6B7280] dark:text-slate-400">
          Access your saved bookmarks, reading history, and personalized preferences.
        </p>
      </div>

      {redirectReason && !error && (
        <div className="mb-4 rounded-lg border border-[#1E3A8A]/20 bg-[#1E3A8A]/5 px-4 py-3 text-xs font-medium text-[#1E3A8A] dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300">
          {redirectReason}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="mb-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-[#111827] dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626] dark:text-red-400" />
            <div>
              <p>{error}</p>
              {unverifiedEmail && (
                <button
                  type="button"
                  onClick={() => onNavigateVerifyEmail(unverifiedEmail)}
                  className="mt-2 inline-flex items-center gap-1 font-semibold text-[#DC2626] underline hover:opacity-80 dark:text-red-200"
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
          <div className="grow border-t border-[#E5E7EB] dark:border-slate-800" />
          <span className="mx-3 shrink text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] dark:text-slate-400">
            or with email
          </span>
          <div className="grow border-t border-[#E5E7EB] dark:border-slate-800" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="login-email"
              className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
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
              className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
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
              className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#1E3A8A] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#172554] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{submitting ? "Signing in..." : "Sign in"}</span>
          </button>
        </form>
      </div>

      <p className="mt-6 text-center text-xs text-[#6B7280] dark:text-slate-400">
        Don&apos;t have an account?{" "}
        <button
          type="button"
          onClick={onNavigateSignup}
          className="font-semibold text-[#1E3A8A] underline hover:text-[#172554] dark:text-blue-400"
        >
          Create an account
        </button>
      </p>
    </AuthShell>
  );
}
