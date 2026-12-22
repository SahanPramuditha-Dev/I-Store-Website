function cx(...parts) {
  return parts.filter(Boolean).join(" ");
}

export default function ScrollTable({
  children,
  className = "",
  contentClassName = "",
  maxHeightClass = "max-h-[70vh]",
  minWidth = "max-content",
  ariaLabel = "Scrollable table",
}) {
  return (
    <div
      className={cx(
        "min-w-0 overflow-x-auto overflow-y-auto overscroll-contain custom-scrollbar rounded-xl border border-token-border-subtle dark:border-white/10 bg-surface-ground dark:bg-black/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/50",
        maxHeightClass,
        className,
      )}
      role="region"
      aria-label={ariaLabel}
      tabIndex={0}
    >
      <div className={cx("min-w-max", contentClassName)} style={{ minWidth }}>
        {children}
      </div>
    </div>
  );
}
