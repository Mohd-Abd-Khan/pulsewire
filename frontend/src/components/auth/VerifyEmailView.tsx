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
import { AuthShell } from "./AuthShell";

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
    <AuthShell>
      <div className="mb-6">
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-[#059669]/10 text-[#059669] dark:bg-emerald-500/20 dark:text-emerald-300">
          <MailCheck className="h-5 w-5" />
        </div>
        <h1 className="font-editorial text-2xl font-bold text-[#111827] sm:text-3xl dark:text-white">
          Verify your email
        </h1>
        <p className="mt-1.5 text-sm text-[#6B7280] dark:text-slate-400">
          Enter the 6-digit verification code sent to your inbox. Codes expire after 5 minutes.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-[#111827] dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#DC2626] dark:text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {infoMessage && (
        <div
          role="status"
          className="mb-4 flex items-start gap-2.5 rounded-lg border border-[#059669]/30 bg-[#059669]/10 px-4 py-3 text-xs text-[#059669] dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{infoMessage}</span>
        </div>
      )}

      <form onSubmit={handleVerifySubmit} className="space-y-4" noValidate>
        <div>
          <label
            htmlFor="verify-email"
            className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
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
            className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          />
        </div>

        <div>
          <label
            htmlFor="verify-otp"
            className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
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
            className="tabular-nums w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-3 text-center font-mono text-xl font-bold tracking-[0.4em] text-[#111827] placeholder:tracking-normal placeholder:font-normal placeholder:text-[#6B7280] focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#1E3A8A] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#172554] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
        >
          {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
          <span>{submitting ? "Verifying..." : "Verify email"}</span>
        </button>
      </form>

      <div className="mt-5 flex items-center justify-between gap-3 border-t border-[#E5E7EB] pt-4 dark:border-slate-800">
        <button
          type="button"
          onClick={handleResend}
          disabled={resending || cooldownSeconds > 0}
          className="tabular-nums inline-flex items-center gap-1.5 text-xs font-semibold text-[#111827] hover:text-[#1E3A8A] disabled:cursor-not-allowed disabled:text-[#6B7280] dark:text-slate-300 dark:hover:text-white dark:disabled:text-slate-500"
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

        <div className="flex items-center gap-3 text-xs text-[#6B7280] dark:text-slate-400">
          <button
            type="button"
            onClick={onNavigateSignup}
            className="font-medium underline hover:text-[#111827] dark:hover:text-slate-200"
          >
            Edit signup
          </button>
          <button
            type="button"
            onClick={onNavigateLogin}
            className="font-medium underline hover:text-[#111827] dark:hover:text-slate-200"
          >
            Sign in
          </button>
        </div>
      </div>
    </AuthShell>
  );
}
