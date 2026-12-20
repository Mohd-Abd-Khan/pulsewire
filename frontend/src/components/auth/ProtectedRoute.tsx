import { useEffect } from "react";
import { Loader2, Lock } from "lucide-react";
import { useAuth } from "../../context/AuthContext";

interface ProtectedRouteProps {
  children: React.ReactNode;
  onRequireAuth?: () => void;
}

export function ProtectedRoute({
  children,
  onRequireAuth,
}: ProtectedRouteProps) {
  const { status, isAuthenticated } = useAuth();

  useEffect(() => {
    if (status === "unauthenticated" && onRequireAuth) {
      onRequireAuth();
    }
  }, [status, onRequireAuth]);

  if (status === "initializing") {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center justify-center gap-3 px-4 py-16 text-center">
        <Loader2 className="h-6 w-6 animate-spin text-slate-700 dark:text-indigo-400" />
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Checking your PulseWire session...
        </p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="mx-auto max-w-md px-4 py-14 text-center">
        <div className="rounded-2xl border border-stone-200 bg-white p-8 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-stone-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200">
            <Lock className="h-5 w-5" />
          </div>
          <h2 className="font-editorial text-xl font-bold text-slate-900 dark:text-slate-100">
            Sign in required
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Please sign in to access your saved articles, reading history, and preferences.
          </p>
          {onRequireAuth && (
            <button
              type="button"
              onClick={onRequireAuth}
              className="mt-5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500"
            >
              Go to Sign In
            </button>
          )}
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
