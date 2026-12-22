import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";

function cx(...parts) {
  return parts.filter(Boolean).join(" ");
}

export default function AppModal({
  open,
  onClose,
  children,
  className = "",
  panelClassName = "",
  title = "",
  headerClassName = "",
  headerActions = null,
  footer = null,
  closeOnEscape = true,
}) {
  const panelRef = useRef(null);
  const titleId = useId();
  const titleIsNode = title !== null && typeof title === "object";

  const pointerStartedInsideRef = useRef(false);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    const node = panelRef.current;
    const content = node?.querySelector("[data-modal-content]");
    const focusable =
      content?.querySelector(
        '[data-modal-initial-focus], input, select, textarea, [tabindex]:not([tabindex="-1"])',
      ) ||
      node?.querySelector(
        '[data-modal-initial-focus], input, select, textarea, [tabindex]:not([tabindex="-1"])',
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

  return (
    <div
      className={cx("app-modal-backdrop fixed inset-0 z-[120] flex items-center justify-center bg-black/60 dark:bg-black/75 p-4 backdrop-blur-sm", className)}
      onPointerUp={(event) => {
        // Only close when pointer up happens directly on the overlay (not the panel),
        // and the pointer DID NOT start inside the panel. This avoids closing the
        // modal when the user selects text or drags from inside the modal to outside.
        if (event.target === event.currentTarget && !pointerStartedInsideRef.current) {
          onClose?.();
        }
        pointerStartedInsideRef.current = false;
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : "Dialog"}
        className={cx(
          "app-modal-panel flex w-full max-w-2xl max-h-[90vh] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white dark:border-white/10 dark:bg-surface-card shadow-2xl text-slate-900 dark:text-slate-100",
          panelClassName,
        )}
        onClick={(event) => event.stopPropagation()}
        onPointerDown={() => {
          // Mark that a pointer interaction started inside the panel so an eventual
          // pointerup outside the panel (e.g., from a drag/selection) won't trigger close.
          pointerStartedInsideRef.current = true;
        }}
      >
        {(title || headerActions || onClose) && (
          <div className={cx("flex justify-between gap-3 border-b border-slate-200 dark:border-white/[0.08] px-5 py-4", headerClassName || "items-start")}>
            <div className="min-w-0 flex-1">
              {title ? (
                titleIsNode ? (
                  <div id={titleId}>{title}</div>
                ) : (
                  <h3 id={titleId} className="min-w-0 truncate text-base font-semibold tracking-tight text-slate-900 dark:text-white">
                    {title}
                  </h3>
                )
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {headerActions}
              {onClose ? (
                <button
                  type="button"
                  onClick={onClose}
                  className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 dark:border-white/[0.08] bg-slate-50 dark:bg-white/[0.04] text-slate-500 dark:text-slate-400 transition-colors hover:bg-slate-100 dark:hover:bg-white/10 hover:text-slate-900 dark:hover:text-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60"
                  aria-label="Close dialog"
                >
                  <X size={15} />
                </button>
              ) : null}
            </div>
          </div>
        )}
        <div data-modal-content className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar">{children}</div>
        {footer ? <div className="app-sticky-actions shrink-0 px-5 py-3.5 border-t border-slate-200 dark:border-white/[0.08]">{footer}</div> : null}
      </div>
    </div>
  );
}
