import type { LucideIcon } from "lucide-react";

interface SidebarNavigationItemProps {
  label: string;
  icon: LucideIcon;
  isActive: boolean;
  collapsed: boolean;
  count?: number;
  badgeText?: string;
  accentDotClass?: string;
  onClick: () => void;
}

export function SidebarNavigationItem({
  label,
  icon: Icon,
  isActive,
  collapsed,
  count,
  badgeText,
  accentDotClass,
  onClick,
}: SidebarNavigationItemProps) {
  return (
    <div className="group/nav relative">
      <button
        type="button"
        onClick={onClick}
        aria-current={isActive ? "page" : undefined}
        title={collapsed ? label : undefined}
        className={`flex w-full items-center rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] dark:focus-visible:outline-[#2563EB] ${
          collapsed ? "lg:justify-center lg:px-0" : "justify-between gap-2.5"
        } ${
          isActive
            ? "bg-[#1E3A8A]/10 font-semibold text-[#1E3A8A] dark:bg-[#2563EB]/20 dark:text-blue-300"
            : "text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <Icon
            className={`h-4 w-4 shrink-0 ${
              isActive
                ? "text-[#1E3A8A] dark:text-blue-300"
                : "text-[#6B7280] group-hover/nav:text-[#111827] dark:text-slate-400 dark:group-hover/nav:text-white"
            }`}
            aria-hidden="true"
          />
          <span
            className={`truncate ${
              collapsed ? "lg:sr-only" : ""
            }`}
          >
            {label}
          </span>
        </span>

        {!collapsed && (
          <span className="flex shrink-0 items-center gap-1.5">
            {accentDotClass && !isActive && (
              <span
                aria-hidden="true"
                className={`h-1.5 w-1.5 rounded-full ${accentDotClass}`}
              />
            )}
            {badgeText && !isActive && (
              <span className="rounded bg-[#1E3A8A]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#1E3A8A] dark:bg-[#2563EB]/20 dark:text-blue-300">
                {badgeText}
              </span>
            )}
            {typeof count === "number" && (
              <span
                className={`tabular-nums rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${
                  isActive
                    ? "bg-[#1E3A8A] text-white dark:bg-[#2563EB]"
                    : "bg-[#F3F4F6] text-[#6B7280] dark:bg-slate-800 dark:text-slate-300"
                }`}
              >
                {count}
              </span>
            )}
          </span>
        )}
      </button>

      {collapsed && (
        <span
          role="tooltip"
          className="pointer-events-none fixed left-[76px] z-50 hidden -translate-y-1/2 rounded-md border border-[#E5E7EB] bg-[#111827] px-2.5 py-1 text-xs font-medium whitespace-nowrap text-white opacity-0 shadow-md transition-opacity duration-150 group-hover/nav:opacity-100 group-focus-within/nav:opacity-100 lg:inline-block dark:border-slate-700"
          style={{ marginTop: "-18px" }}
        >
          {label}
          {typeof count === "number" ? ` (${count})` : ""}
        </span>
      )}
    </div>
  );
}
