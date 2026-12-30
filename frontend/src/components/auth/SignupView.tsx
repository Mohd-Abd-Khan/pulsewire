import { useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, UserPlus } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import {
  normalizeEmailInput,
  sanitizeProfileName,
  validateEmail,
  validateName,
  validatePassword,
} from "../../utils/authValidation";
import { AuthShell } from "./AuthShell";
import { GoogleSignInButton } from "./GoogleSignInButton";

interface SignupViewProps {
  onVerificationRequired: (email: string, cooldownSeconds: number) => void;
  onNavigateLogin: () => void;
}

export function SignupView({
  onVerificationRequired,
  onNavigateLogin,
}: SignupViewProps) {
  const { signup, startGoogleSignIn } = useAuth();

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);

    const cleanedName = sanitizeProfileName(name);
    const normalizedEmail = normalizeEmailInput(email);

    const nameErr = validateName(cleanedName);
    if (nameErr) {
      setError(nameErr);
      return;
    }
    const emailErr = validateEmail(normalizedEmail);
    if (emailErr) {
      setError(emailErr);
      return;
    }
    const passwordErr = validatePassword(password);
    if (passwordErr) {
      setError(passwordErr);
      return;
    }

    setSubmitting(true);
    try {
      const res = await signup(cleanedName, normalizedEmail, password);
      setSuccessMessage(res.message);
      onVerificationRequired(res.email, res.resendCooldownSeconds);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to create account right now."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell>
      <div className="mb-6">
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-[#1E3A8A]/10 text-[#1E3A8A] dark:bg-blue-500/20 dark:text-blue-300">
          <UserPlus className="h-5 w-5" />
        </div>
        <h1 className="font-editorial text-2xl font-bold text-[#111827] sm:text-3xl dark:text-white">
          Create your PulseWire account
        </h1>
        <p className="mt-1.5 text-sm text-[#6B7280] dark:text-slate-400">
          Verify your email with a 6-digit OTP or continue instantly with Google.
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

      {successMessage && (
        <div
          role="status"
          className="mb-4 flex items-start gap-2.5 rounded-lg border border-[#059669]/30 bg-[#059669]/10 px-4 py-3 text-xs text-[#059669] dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      <div className="space-y-4">
        <GoogleSignInButton
          onClick={() => startGoogleSignIn("/")}
          disabled={submitting}
          label="Sign up with Google"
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
              htmlFor="signup-name"
              className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
            >
              Full name
            </label>
            <input
              id="signup-name"
              type="text"
              autoComplete="name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Aarav Sharma"
              className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
          </div>

          <div>
            <label
              htmlFor="signup-email"
              className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
            >
              Email address
            </label>
            <input
              id="signup-email"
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
              htmlFor="signup-password"
              className="mb-1.5 block text-xs font-semibold text-[#111827] dark:text-slate-300"
            >
              Password
            </label>
            <input
              id="signup-password"
              type="password"
              autoComplete="new-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="At least 8 characters with letters & numbers"
              className="w-full rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 text-sm text-[#111827] placeholder:text-[#6B7280] focus:border-[#1E3A8A] focus:bg-white focus:ring-2 focus:ring-[#1E3A8A]/15 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            />
            <p className="mt-1 text-[11px] text-[#6B7280] dark:text-slate-400">
              8–128 characters, including at least one letter and one number.
            </p>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#1E3A8A] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#172554] disabled:cursor-not-allowed disabled:opacity-60 dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
            <span>
              {submitting ? "Sending verification code..." : "Create account"}
            </span>
          </button>
        </form>
      </div>

      <p className="mt-6 text-center text-xs text-[#6B7280] dark:text-slate-400">
        Already verified?{" "}
        <button
          type="button"
          onClick={onNavigateLogin}
          className="font-semibold text-[#1E3A8A] underline hover:text-[#172554] dark:text-blue-400"
        >
          Sign in
        </button>
      </p>
    </AuthShell>
  );
}
