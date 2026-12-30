import { useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import { AuthShell } from "./AuthShell";

interface OAuthCallbackViewProps {
  onSuccess: () => void;
  onNavigateLogin: () => void;
  onNavigateDiscover: () => void;
}

export function OAuthCallbackView({
  onSuccess,
  onNavigateLogin,
  onNavigateDiscover,
}: OAuthCallbackViewProps) {
  const { status, isAuthenticated, restoreSession } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const checkedRef = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const providerError = params.get("error");
    if (providerError) {
      setError(
        "Google sign-in was cancelled or could not be verified. Please try again."
      );
      return;
    }

    if (status === "initializing") {
      return;
    }

    if (isAuthenticated) {
      onSuccess();
      return;
    }

    if (checkedRef.current) {
      setError(
        "Unable to complete Google sign-in session. Please try signing in again."
      );
      return;
    }

    checkedRef.current = true;
    void restoreSession().then((ok) => {
      if (ok) {
        onSuccess();
      } else {
        setError(
          "Unable to complete Google sign-in session. Please try signing in again."
        );
      }
    });
  }, [isAuthenticated, onSuccess, restoreSession, status]);

  return (
    <AuthShell>
      <div className="py-10 text-center">
        {!error ? (
          <div className="flex flex-col items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#1E3A8A]/10 text-[#1E3A8A] dark:bg-blue-500/20 dark:text-blue-300">
              <Loader2 className="h-6 w-6 animate-spin" />
            </span>
            <h1 className="font-editorial text-2xl font-bold text-[#111827] dark:text-white">
              Completing Google sign-in
            </h1>
            <p className="text-sm text-[#6B7280] dark:text-slate-400">
              Establishing your secure session...
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-50 text-[#DC2626] dark:bg-red-950/50 dark:text-red-400">
              <AlertCircle className="h-6 w-6" />
            </div>
            <h1 className="font-editorial text-2xl font-bold text-[#111827] dark:text-white">
              Google Sign-In Failed
            </h1>
            <p className="max-w-sm text-sm text-[#6B7280] dark:text-slate-300">
              {error}
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={onNavigateLogin}
                className="rounded-lg bg-[#1E3A8A] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#172554] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
              >
                Back to Sign In
              </button>
              <button
                type="button"
                onClick={onNavigateDiscover}
                className="rounded-lg border border-[#E5E7EB] px-5 py-2.5 text-sm font-medium text-[#111827] hover:bg-[#F3F4F6] dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Browse Public Feed
              </button>
            </div>
          </div>
        )}
      </div>
    </AuthShell>
  );
}
