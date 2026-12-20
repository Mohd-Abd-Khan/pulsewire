import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  MailCheck,
  RefreshCw,
} from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import {
  normalizeEmailInput,
  validateEmail,
  validateOtp,
} from "../../utils/authValidation";

interface VerifyEmailViewProps {
  initialEmail?: string | null;
  initialCooldownSeconds?: number;
  onSuccess: () => void;
  onNavigateSignup: () => void;
  onNavigateLogin: () => void;
}

export function VerifyEmailView({
  initialEmail,
  initialCooldownSeconds = 0,
  onSuccess,
  onNavigateSignup,
  onNavigateLogin,
}: VerifyEmailViewProps) {
  const { verifyEmail, resendOtp, pendingVerificationEmail } = useAuth();

  const [email, setEmail] = useState(
    initialEmail ?? pendingVerificationEmail ?? ""
  );
  const [otp, setOtp] = useState("");
  const [cooldownSeconds, setCooldownSeconds] = useState(
    initialCooldownSeconds
  );
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);

  useEffect(() => {
    const resolved = initialEmail ?? pendingVerificationEmail;
    if (resolved) {
      setEmail(resolved);
    }
  }, [initialEmail, pendingVerificationEmail]);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSeconds((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds]);

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    const normalizedEmail = normalizeEmailInput(email);
    const emailErr = validateEmail(normalizedEmail);
    if (emailErr) {
      setError(emailErr);
      return;
    }

    const trimmedOtp = otp.trim();
    const otpErr = validateOtp(trimmedOtp);
    if (otpErr) {
      setError(otpErr);
      return;
    }

    setSubmitting(true);
    try {
      await verifyEmail(normalizedEmail, trimmedOtp);
      onSuccess();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to verify code. Please try again."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleResend = async () => {
    setError(null);
    setInfoMessage(null);

    const normalizedEmail = normalizeEmailInput(email);
    const emailErr = validateEmail(normalizedEmail);
    if (emailErr) {
      setError(emailErr);
      return;
    }

    setResending(true);
    try {
      const res = await resendOtp(normalizedEmail);
      setCooldownSeconds(res.resendCooldownSeconds);
      setInfoMessage(
        `${res.message} The 6-digit code expires in ${Math.round(res.otpExpiresInSeconds / 60)} minutes.`
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to resend verification code right now."
      );
    } finally {
      setResending(false);
    }
  };

  return (
    <section className="mx-auto w-full max-w-md px-4 py-10 sm:px-6">
      <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-xs sm:p-8 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-6">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 text-white dark:bg-indigo-600">
            <MailCheck className="h-5 w-5" />
          </div>
          <h1 className="font-editorial text-2xl font-bold text-slate-900 dark:text-slate-100">
            Verify your email
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Enter the 6-digit verification code sent to your inbox. Codes expire after 5 minutes.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-xs text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        {infoMessage && (
          <div
            role="status"
            className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-xs text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span>{infoMessage}</span>
          </div>
        )}

        <form onSubmit={handleVerifySubmit} className="space-y-4" noValidate>
          <div>
            <label
              htmlFor="verify-email"
              className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              Email address
            </label>
            <input
              id="verify-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="aarav@example.com"
              className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-indigo-500"
            />
          </div>

          <div>
            <label
              htmlFor="verify-otp"
              className="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-300"
            >
              6-digit verification code
            </label>
            <input
              id="verify-otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))}
              placeholder="123456"
              className="w-full rounded-xl border border-stone-300 bg-white px-3.5 py-2.5 text-center font-mono text-lg tracking-[0.35em] text-slate-900 placeholder:tracking-normal placeholder:text-slate-400 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/10 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 dark:focus:border-indigo-500"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60 dark:bg-indigo-600 dark:hover:bg-indigo-500"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>{submitting ? "Verifying..." : "Verify email"}</span>
          </button>
        </form>

        <div className="mt-5 flex items-center justify-between gap-3 border-t border-stone-200 pt-4 dark:border-slate-800">
          <button
            type="button"
            onClick={handleResend}
            disabled={resending || cooldownSeconds > 0}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-950 disabled:cursor-not-allowed disabled:text-slate-400 dark:text-slate-300 dark:hover:text-white dark:disabled:text-slate-500"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${resending ? "animate-spin" : ""}`}
            />
            {cooldownSeconds > 0
              ? `Resend in ${cooldownSeconds}s`
              : resending
                ? "Sending..."
                : "Resend code"}
          </button>

          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <button
              type="button"
              onClick={onNavigateSignup}
              className="font-medium underline hover:text-slate-800 dark:hover:text-slate-200"
            >
              Edit signup
            </button>
            <button
              type="button"
              onClick={onNavigateLogin}
              className="font-medium underline hover:text-slate-800 dark:hover:text-slate-200"
            >
              Sign in
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
