export function ArticleSkeleton() {
  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white dark:border-slate-800 dark:bg-[#111827]">
      <div className="aspect-[16/10] w-full animate-pulse bg-slate-200/80 dark:bg-slate-800" />
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="flex items-center gap-2">
          <div className="h-3.5 w-20 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
          <div className="h-3.5 w-16 animate-pulse rounded bg-slate-100 dark:bg-slate-800/70" />
        </div>
        <div className="h-5 w-full animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
        <div className="h-5 w-4/5 animate-pulse rounded bg-slate-200 dark:bg-slate-800" />
        <div className="mt-1 space-y-2">
          <div className="h-3.5 w-full animate-pulse rounded bg-slate-100 dark:bg-slate-800/70" />
          <div className="h-3.5 w-5/6 animate-pulse rounded bg-slate-100 dark:bg-slate-800/70" />
        </div>
        <div className="mt-auto flex items-center justify-between border-t border-[#E5E7EB] pt-3.5 dark:border-slate-800">
          <div className="h-8 w-24 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
          <div className="h-8 w-24 animate-pulse rounded-lg bg-slate-200 dark:bg-slate-800" />
        </div>
      </div>
    </div>
  );
}
