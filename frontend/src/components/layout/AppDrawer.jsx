import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";

function cx(...parts) {
  return parts.filter(Boolean).join(" ");
}

export default function AppDrawer({
  open,
  onClose,
  children,
  className = "",
  panelClassName = "",
  side = "right",
  title = "",
  subtitle = "",
  headerActions = null,
  footer = null,
  closeOnEscape = true,
}) {
  const panelRef = useRef(null);
  const titleId = useId();

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    const node = panelRef.current;
    const focusable = node?.querySelector(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    );
    if (!node?.contains(document.activeElement)) {
      focusable?.focus?.();
    }

    return () => {
      if (previous && typeof previous.focus === "function") {
        previous.focus();
      }
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const node = panelRef.current;

    const onKeyDown = (event) => {
      if (event.key === "Escape" && closeOnEscape) {
        event.preventDefault();
        onCloseRef.current?.();
        return;
      }
      if (event.key !== "Tab" || !node) return;
      const items = Array.from(
        node.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'),
      ).filter((item) => !item.disabled && item.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [closeOnEscape, open]);

  if (!open) return null;

  const alignClass = side === "left" ? "justify-start" : "justify-end";

  return (
    <div className={cx("fixed inset-0 z-[120] flex", alignClass, className)}>
      <button type="button" className="app-modal-backdrop flex-1 bg-black/55 backdrop-blur-sm" onClick={onClose} aria-label="Close drawer" disabled={!onClose} />
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : "Drawer"}
        className={cx(
          "h-full w-full max-w-[calc(100vw-1rem)] border-token-border bg-surface-card text-token-text-primary shadow-2xl overflow-hidden flex flex-col",
          side === "left" ? "app-drawer-panel-left border-r sm:max-w-lg" : "app-drawer-panel-right border-l sm:max-w-xl",
          panelClassName,
        )}
      >
        {(title || subtitle || headerActions) ? (
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-token-border px-5 py-4">
            <div className="min-w-0">
              {title ? <h3 id={titleId} className="truncate text-base font-semibold tracking-tight">{title}</h3> : null}
              {subtitle ? <p className="mt-1 text-xs text-token-text-muted">{subtitle}</p> : null}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {headerActions}
              {onClose ? (
                <button
                  type="button"
                  onClick={onClose}
                  className="grid h-8 w-8 place-items-center rounded-lg border border-token-border bg-surface-elevated text-token-text-secondary transition-colors hover:border-token-border-strong hover:text-token-text-primary active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60"
                  aria-label="Close drawer"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">{children}</div>
        {footer ? <div className="app-sticky-actions shrink-0 px-5 py-3.5">{footer}</div> : null}
      </aside>
    </div>
  );
}
