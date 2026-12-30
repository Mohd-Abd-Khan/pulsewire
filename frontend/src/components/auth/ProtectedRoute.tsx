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
        <Loader2 className="h-6 w-6 animate-spin text-[#1E3A8A] dark:text-blue-400" />
        <p className="text-sm text-[#6B7280] dark:text-slate-400">
          Checking your PulseWire session...
        </p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="mx-auto max-w-md px-4 py-14 text-center">
        <div className="rounded-xl border border-[#E5E7EB] bg-white p-8 dark:border-slate-800 dark:bg-[#111827]">
          <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-[#F3F4F6] text-[#1E3A8A] dark:bg-slate-800 dark:text-blue-300">
            <Lock className="h-5 w-5" />
          </div>
          <h2 className="font-editorial text-xl font-bold text-[#111827] dark:text-slate-100">
            Sign in required
          </h2>
          <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
            Please sign in to access your saved articles, reading history, and preferences.
          </p>
          {onRequireAuth && (
            <button
              type="button"
              onClick={onRequireAuth}
              className="mt-5 rounded-lg bg-[#1E3A8A] px-4 py-2 text-sm font-semibold text-white hover:bg-[#172554] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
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
