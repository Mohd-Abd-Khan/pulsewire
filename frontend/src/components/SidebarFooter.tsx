import type { HealthResponse } from "../types/news";

interface SidebarFooterProps {
  health: HealthResponse | null;
  collapsed: boolean;
}

export function SidebarFooter({ health, collapsed }: SidebarFooterProps) {
  if (!health) {
    return null;
  }

  const dbConnected = health.database?.status === "connected";
  const hasNewsProviderField = Boolean(health.newsProvider);
  const providerReady = hasNewsProviderField
    ? health.newsProvider?.status === "configured"
    : health.status === "ok";
  const feedLabel = hasNewsProviderField
    ? providerReady
      ? `Feed: ${health.newsProvider?.provider?.toUpperCase()}`
      : "API Key Needed"
    : "API Ready";

  const aiStatus = health.aiService;
  const aiReady = aiStatus?.status === "ok";
  const aiLabel = aiStatus
    ? aiReady
      ? "AI Ready"
      : aiStatus.status === "unconfigured"
        ? "AI Setup Needed"
        : "AI Offline"
    : null;

  const dbLabel = dbConnected ? "MongoDB Connected" : "MongoDB Offline";
  const tooltipSummary = [feedLabel, dbLabel, aiLabel].filter(Boolean).join(" · ");

  if (collapsed) {
    return (
      <div
        className="group/footer relative hidden border-t border-[#E5E7EB] py-3 lg:flex lg:flex-col lg:items-center lg:gap-1.5 dark:border-slate-800"
        tabIndex={0}
        aria-label={tooltipSummary}
      >
        <span
          className={`h-2 w-2 rounded-full ${
            providerReady ? "bg-[#059669]" : "bg-amber-500"
          }`}
        />
        <span
          className={`h-2 w-2 rounded-full ${
            dbConnected ? "bg-[#059669]" : "bg-[#DC2626]"
          }`}
        />
        {aiStatus && (
          <span
            className={`h-2 w-2 rounded-full ${
              aiReady
                ? "bg-[#059669]"
                : aiStatus.status === "unconfigured"
                  ? "bg-amber-500"
                  : "bg-[#DC2626]"
            }`}
          />
        )}
        <span
          role="tooltip"
          className="pointer-events-none fixed left-[76px] z-50 rounded-md border border-[#E5E7EB] bg-[#111827] px-2.5 py-1 text-[11px] font-medium whitespace-nowrap text-white opacity-0 shadow-md transition-opacity duration-150 group-hover/footer:opacity-100 group-focus-visible/footer:opacity-100 dark:border-slate-700"
        >
          {tooltipSummary}
        </span>
      </div>
    );
  }

  return (
    <div className="border-t border-[#E5E7EB] px-4 py-3 text-[11px] text-[#6B7280] dark:border-slate-800 dark:text-slate-400">
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              providerReady ? "bg-[#059669]" : "bg-amber-500"
            }`}
          />
          <span className="truncate font-medium">{feedLabel}</span>
        </div>

        <div className="flex items-center gap-2">
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
              dbConnected ? "bg-[#059669]" : "bg-[#DC2626]"
            }`}
          />
          <span className="truncate font-medium">{dbLabel}</span>
        </div>

        {aiLabel && (
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                aiReady
                  ? "bg-[#059669]"
                  : aiStatus?.status === "unconfigured"
                    ? "bg-amber-500"
                    : "bg-[#DC2626]"
              }`}
            />
            <span className="truncate font-medium">{aiLabel}</span>
          </div>
        )}
      </div>
    </div>
  );
}
