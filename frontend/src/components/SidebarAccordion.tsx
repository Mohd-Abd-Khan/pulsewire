import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

interface SidebarAccordionProps {
  title: string;
  collapsed: boolean;
  defaultOpen?: boolean;
  children: ReactNode;
}

export function SidebarAccordion({
  title,
  collapsed,
  defaultOpen = true,
  children,
}: SidebarAccordionProps) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const contentId = useId();
  const expanded = collapsed ? true : isOpen;

  return (
    <div className="py-2">
      {!collapsed ? (
        <button
          type="button"
          onClick={() => setIsOpen((prev) => !prev)}
          aria-expanded={isOpen}
          aria-controls={contentId}
          className="mb-1 flex w-full items-center justify-between rounded-md px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6B7280] transition-colors duration-200 hover:text-[#111827] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] dark:text-slate-400 dark:hover:text-slate-200 dark:focus-visible:outline-[#2563EB]"
        >
          <span>{title}</span>
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform duration-200 ${
              isOpen ? "rotate-0" : "-rotate-90"
            }`}
            aria-hidden="true"
          />
        </button>
      ) : (
        <div
          aria-hidden="true"
          className="mx-3 my-2 hidden border-t border-[#E5E7EB] lg:block dark:border-slate-800"
        />
      )}

      <div
        id={contentId}
        className={`grid transition-[grid-template-rows,opacity] duration-250 ease-in-out ${
          expanded ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
        }`}
      >
        <div className="overflow-hidden">
          <div className="space-y-0.5">{children}</div>
        </div>
      </div>
    </div>
  );
}
