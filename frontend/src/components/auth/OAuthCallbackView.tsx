import { useEffect, useRef, useState } from "react";
import { AlertCircle, Loader2 } from "lucide-react";
import { useAuth } from "../../context/AuthContext";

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
    <section className="mx-auto w-full max-w-md px-4 py-14 sm:px-6">
      <div className="rounded-2xl border border-stone-200 bg-white p-8 text-center shadow-xs dark:border-slate-800 dark:bg-slate-900">
        {!error ? (
          <div className="flex flex-col items-center gap-3">
            <Loader2 className="h-8 w-8 animate-spin text-slate-900 dark:text-indigo-400" />
            <h1 className="font-editorial text-xl font-bold text-slate-900 dark:text-slate-100">
              Completing Google sign-in
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              Establishing your secure session...
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:text-rose-400">
              <AlertCircle className="h-6 w-6" />
            </div>
            <h1 className="font-editorial text-xl font-bold text-slate-900 dark:text-slate-100">
              Google Sign-In Failed
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">{error}</p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={onNavigateLogin}
                className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
              >
                Back to Sign In
              </button>
              <button
                type="button"
                onClick={onNavigateDiscover}
                className="rounded-xl border border-stone-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-stone-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Browse Public Feed
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
