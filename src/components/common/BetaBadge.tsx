export default function BetaBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] leading-none font-bold tracking-wider text-emerald-600 uppercase select-none dark:border-emerald-400/30 dark:bg-emerald-500/15 dark:text-emerald-400 ${className}`}
    >
      BETA
    </span>
  );
}
