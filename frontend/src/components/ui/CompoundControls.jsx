import { createContext, useContext, useState } from "react";
import { MenuItem } from "@mui/material";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { ActionDropdown } from "../Dropdown";

function cx(...parts) {
  return parts.filter(Boolean).join(" ");
}

/* ==========================================================================
   SegmentedControl (Compound Component)
   ========================================================================== */

const SegmentedContext = createContext(null);

function SegmentedControlRoot({
  value,
  onChange,
  options,
  ariaLabel = "Options",
  size = "sm",
  className = "",
  children,
}) {
  return (
    <SegmentedContext.Provider value={{ value, onChange, size }}>
      <div
        role="group"
        aria-label={ariaLabel}
        className={cx(
          "segmented-control inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-100/80 p-0.5 dark:border-white/[0.08] dark:bg-surface-input",
          className,
        )}
      >
        {Array.isArray(options)
          ? options.map((opt) => {
              const optValue = typeof opt === "object" ? opt.value : opt;
              const optLabel = typeof opt === "object" ? opt.label : String(opt);
              const optDisabled = typeof opt === "object" ? Boolean(opt.disabled) : false;
              const optCount = typeof opt === "object" ? opt.count : undefined;
              return (
                <SegmentedControlItem
                  key={String(optValue)}
                  value={optValue}
                  disabled={optDisabled}
                  count={optCount}
                >
                  {optLabel}
                </SegmentedControlItem>
              );
            })
          : children}
      </div>
    </SegmentedContext.Provider>
  );
}

function SegmentedControlItem({ value, disabled = false, count, className = "", children }) {
  const ctx = useContext(SegmentedContext);
  const active = ctx?.value === value;
  const sizeClass = ctx?.size === "md" ? "px-3 py-1.5 text-xs" : "px-2.5 py-1 text-xs";

  return (
    <button
      type="button"
      disabled={disabled}
      aria-pressed={active}
      onClick={() => ctx?.onChange?.(value)}
      className={cx(
        "segmented-control-item inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/60 disabled:opacity-50",
        sizeClass,
        active
          ? "bg-white text-slate-900 shadow-sm dark:bg-surface-elevated dark:text-white"
          : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100",
        className,
      )}
    >
      <span>{children}</span>
      {count !== undefined && count !== null && (
        <span
          className={cx(
            "rounded px-1.5 py-0.5 text-[10px] font-semibold tabular-nums",
            active
              ? "bg-indigo-500/15 text-indigo-700 dark:text-indigo-300"
              : "bg-slate-200/80 text-slate-600 dark:bg-white/[0.06] dark:text-slate-400",
          )}
        >
          {count}
        </span>
      )}
    </button>
  );
}

export const SegmentedControl = Object.assign(SegmentedControlRoot, {
  Item: SegmentedControlItem,
});

/* ==========================================================================
   ActionMenu (Compound Dropdown Menu for Secondary / Export Actions)
   ========================================================================== */

const ActionMenuContext = createContext(null);

function ActionMenuRoot({
  label = "Actions",
  icon = null,
  items = null,
  align = "right",
  variant = "secondary",
  size = "sm",
  iconOnly = false,
  ariaLabel,
  className = "",
  children,
}) {
  const [anchorEl, setAnchorEl] = useState(null);
  const open = Boolean(anchorEl);

  const close = () => setAnchorEl(null);
  const variantClass =
    variant === "primary"
      ? "btn-primary"
      : variant === "ghost"
        ? "btn-ghost"
        : "btn-secondary";
  const sizeClass = size === "md" ? "btn-md" : "btn-sm";

  return (
    <ActionMenuContext.Provider value={{ close }}>
      <div className={cx("inline-flex", className)}>
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open ? "true" : undefined}
          aria-label={ariaLabel || (iconOnly ? label : undefined)}
          onClick={(e) => setAnchorEl(e.currentTarget)}
          className={cx("btn", variantClass, sizeClass, iconOnly ? "!px-2" : "")}
        >
          {icon || (iconOnly ? <MoreHorizontal size={15} aria-hidden="true" /> : null)}
          {!iconOnly && <span>{label}</span>}
          {!iconOnly && (
            <ChevronDown
              size={14}
              aria-hidden="true"
              className={cx(
                "opacity-70 transition-transform duration-150",
                open ? "rotate-180" : "",
              )}
            />
          )}
        </button>

        <ActionDropdown
          anchorEl={anchorEl}
          open={open}
          onClose={close}
          anchorOrigin={{ vertical: "bottom", horizontal: align === "right" ? "right" : "left" }}
          transformOrigin={{ vertical: "top", horizontal: align === "right" ? "right" : "left" }}
        >
          {Array.isArray(items)
            ? items
                .filter(Boolean)
                .map((item, idx) => (
                  <ActionMenuItem
                    key={item.key || item.label || idx}
                    icon={item.icon}
                    tone={item.tone}
                    disabled={item.disabled}
                    onClick={item.onClick}
                  >
                    {item.label}
                  </ActionMenuItem>
                ))
            : children}
        </ActionDropdown>
      </div>
    </ActionMenuContext.Provider>
  );
}

function ActionMenuItem({ icon, tone = "default", disabled = false, onClick, children }) {
  const ctx = useContext(ActionMenuContext);
  const handleClick = (event) => {
    ctx?.close?.();
    onClick?.(event);
  };

  return (
    <MenuItem
      disabled={disabled}
      onClick={handleClick}
      sx={
        tone === "danger"
          ? { color: "var(--color-danger-text, #f43f5e)" }
          : undefined
      }
    >
      <span className="flex items-center gap-2 text-xs font-medium">
        {icon && <span className="shrink-0 opacity-80">{icon}</span>}
        <span>{children}</span>
      </span>
    </MenuItem>
  );
}

export const ActionMenu = Object.assign(ActionMenuRoot, {
  Item: ActionMenuItem,
});
