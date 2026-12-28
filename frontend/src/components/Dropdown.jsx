import { Children, isValidElement, useMemo, useRef, useState } from "react";
import { Autocomplete, Box, FormControl, Menu, MenuItem, Select as MuiSelect, TextField } from "@mui/material";
import { Check, ChevronDown, X } from "lucide-react";

const APP_SELECT_INPUT_SX = {
  borderRadius: "10px",
  backgroundColor: "var(--surface-input)",
  color: "var(--text-primary)",
  fontFamily: "inherit",
  fontWeight: 600,
  transition: "box-shadow 150ms ease, background-color 150ms ease",
  "& .MuiOutlinedInput-notchedOutline": { borderColor: "var(--border-strong)" },
  "&:hover:not(.Mui-disabled) .MuiOutlinedInput-notchedOutline": {
    borderColor: "var(--border-focus)",
  },
  "&.Mui-focused, &:has([aria-expanded='true'])": {
    boxShadow: "0 0 0 3px var(--brand-subtle)",
    "& .MuiOutlinedInput-notchedOutline": { borderColor: "var(--border-focus)" },
  },
  "& .MuiSelect-icon": {
    color: "var(--text-secondary)",
    width: 16,
    height: 16,
    right: 10,
    top: "calc(50% - 8px)",
    transition: "transform 150ms ease",
  },
  "@media (prefers-reduced-motion: reduce)": {
    transition: "none",
    "& .MuiSelect-icon": { transition: "none" },
  },
};

const OPTION_SX = {
  borderRadius: "8px",
  minHeight: 34,
  px: 1.25,
  py: 0.625,
  gap: 1,
  fontFamily: "inherit",
  fontSize: "0.8125rem",
  fontWeight: 500,
  whiteSpace: "normal",
  overflowWrap: "anywhere",
  "&:hover, &.Mui-focusVisible, &.Mui-focused": {
    backgroundColor: "var(--surface-ground)",
  },
  "&.Mui-selected, &[aria-selected='true']": {
    backgroundColor: "var(--brand-subtle)",
    fontWeight: 650,
  },
  "&.Mui-selected:hover, &.Mui-selected.Mui-focusVisible, &[aria-selected='true'].Mui-focused": {
    backgroundColor: "color-mix(in srgb, var(--brand-primary) 22%, var(--surface-card))",
  },
};

const DROPDOWN_SURFACE_SX = {
  backgroundColor: "var(--surface-elevated, #151924)",
  backgroundImage: "none",
  color: "var(--text-primary)",
  border: "1px solid var(--border-strong)",
  borderRadius: "12px",
  boxShadow: "var(--ds-shadow-modal, 0 12px 32px rgba(15, 23, 42, 0.24))",
  maxHeight: "min(340px, calc(100dvh - 32px))",
  maxWidth: "min(460px, calc(100vw - 32px))",
  overscrollBehavior: "contain",
};

const APP_SELECT_MENU_PAPER_SX = {
  ...DROPDOWN_SURFACE_SX,
  mt: 0.75,
  "& .MuiList-root, & .MuiAutocomplete-listbox": { padding: "5px" },
  "& .MuiMenuItem-root, & .MuiAutocomplete-listbox .MuiAutocomplete-option": OPTION_SX,
  "& .dropdown-check": { visibility: "hidden", color: "var(--border-focus)", flexShrink: 0 },
  "& .Mui-selected .dropdown-check, & [aria-selected='true'] .dropdown-check": { visibility: "visible" },
};

const DROPDOWN_MENU_PROPS = {
  disableScrollLock: true,
  anchorOrigin: { vertical: "bottom", horizontal: "left" },
  transformOrigin: { vertical: "top", horizontal: "left" },
};

function DropdownOption({ children }) {
  return (
    <>
      <span style={{ flex: 1, minWidth: 0 }}>{children}</span>
      <Check className="dropdown-check" size={15} aria-hidden="true" />
    </>
  );
}

export function DropdownPanel({ children, ...props }) {
  return <Box {...props} sx={DROPDOWN_SURFACE_SX}>{children}</Box>;
}

export function ActionDropdown(props) {
  return <Menu {...DROPDOWN_MENU_PROPS} {...props} slotProps={{ paper: { sx: APP_SELECT_MENU_PAPER_SX } }} />;
}

export function SuggestionDropdown({ value, onChange, options, placeholder }) {
  return (
    <Autocomplete
      freeSolo
      fullWidth
      inputValue={value}
      onInputChange={(_, nextValue) => onChange(nextValue)}
      options={options}
      slotProps={{ paper: { sx: APP_SELECT_MENU_PAPER_SX } }}
      renderInput={(params) => (
        <TextField
          {...params}
          size="small"
          placeholder={placeholder}
          slotProps={{
            ...params.slotProps,
            htmlInput: { ...params.slotProps.htmlInput, "aria-label": placeholder },
          }}
          sx={{ "& .MuiOutlinedInput-root": { ...APP_SELECT_INPUT_SX, minHeight: 36, fontSize: "0.75rem" } }}
        />
      )}
    />
  );
}

function textFromNode(node) {
  if (node === null || node === undefined || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textFromNode).join("");
  if (isValidElement(node)) return textFromNode(node.props.children);
  return "";
}

function optionsFromChildren(children) {
  const parsed = [];
  const parseOptionNode = (node, groupLabel = "", groupDisabled = false) => {
    const labelText = textFromNode(node?.props?.children).trim();
    const value = node?.props?.value ?? labelText;
    const resolvedLabel = labelText || String(value);
    const label = groupLabel ? `${groupLabel}: ${resolvedLabel}` : resolvedLabel;
    parsed.push({ value, label, disabled: Boolean(node?.props?.disabled || groupDisabled) });
  };

  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;
    if (child.type === "option") {
      parseOptionNode(child);
      return;
    }
    if (child.type === "optgroup") {
      const groupLabel = textFromNode(child.props.label).trim();
      Children.forEach(child.props.children, (opt) => {
        if (!isValidElement(opt) || opt.type !== "option") return;
        parseOptionNode(opt, groupLabel, child.props.disabled);
      });
    }
  });
  return parsed;
}

const APP_SELECT_SIZE_MAP = {
  sm: {
    formControlSize: "small",
    minHeight: 40,
    fontSize: "0.75rem",
    selectPaddingY: "9px",
    selectPaddingX: "10px",
  },
  md: {
    formControlSize: "small",
    minHeight: 40,
    fontSize: "0.75rem",
    selectPaddingY: "9px",
    selectPaddingX: "11px",
  },
  lg: {
    formControlSize: "medium",
    minHeight: 42,
    fontSize: "0.8125rem",
    selectPaddingY: "10px",
    selectPaddingX: "12px",
  },
};

export function resolveSelectSize(size) {
  if (size === "small") return APP_SELECT_SIZE_MAP.sm;
  if (size === "medium") return APP_SELECT_SIZE_MAP.md;
  return APP_SELECT_SIZE_MAP[size] || APP_SELECT_SIZE_MAP.md;
}

function inferSizeFromClassName(className = "") {
  const cls = String(className);
  if (cls.includes("h-9") || cls.includes("!py-1") || cls.includes("!text-xs")) return "sm";
  if (cls.includes("h-11") || cls.includes("text-sm")) return "lg";
  return "md";
}

export function Select({
  className = "",
  children,
  options,
  placeholder,
  size,
  minWidth,
  maxWidth,
  fullWidth = true,
  disabled = false,
  sx = {},
  menuPaperSx = {},
  menuProps = {},
  PaperProps,
  paperProps,
  MenuProps,
  value,
  onChange,
  ...restProps
}) {
  const resolvedOptions = options ?? optionsFromChildren(children);
  const resolvedSize = size || inferSizeFromClassName(className);
  const normalizedClassName = className
    .split(" ")
    // Padding, border and fill belong to the box inside; on the outer wrapper they shrink the control.
    .filter((token) => token && !/^(field|!?(p[xytrbl]?-|rounded|border|bg-).*)$/.test(token))
    .join(" ");

  const resolvedPaperProps = PaperProps || paperProps || MenuProps?.PaperProps || menuProps?.PaperProps;
  const combinedMenuProps = {
    ...(MenuProps || {}),
    ...(menuProps || {}),
    ...(resolvedPaperProps ? { PaperProps: resolvedPaperProps } : {}),
  };

  return (
    <AppSelect
      className={normalizedClassName}
      value={value}
      onChange={onChange}
      options={resolvedOptions}
      placeholder={placeholder ?? null}
      size={resolvedSize}
      minWidth={minWidth}
      maxWidth={maxWidth}
      fullWidth={fullWidth}
      disabled={disabled}
      sx={sx}
      menuPaperSx={menuPaperSx}
      menuProps={combinedMenuProps}
      {...restProps}
    />
  );
}

export function AppSelect({
  value,
  defaultValue,
  onChange,
  id,
  "aria-label": ariaLabel,
  "data-modal-initial-focus": initialFocus,
  inputProps,
  SelectDisplayProps,
  options = [],
  placeholder = null,
  className = "",
  size = "md",
  minWidth = 160,
  maxWidth,
  fullWidth = false,
  disabled = false,
  sx = {},
  menuPaperSx = {},
  menuProps = {},
  selectSx = {},
  ...selectProps
}) {
  const sizeConfig = resolveSelectSize(size);
  const firstEnabled = options.find((option) => !option?.disabled);
  const initialValue = defaultValue ?? (placeholder === null ? firstEnabled?.value ?? firstEnabled ?? "" : "");
  const labelByValue = new Map(
    options.map((opt) =>
      typeof opt === "string" || typeof opt === "number"
        ? [String(opt), String(opt)]
        : [String(opt?.value ?? ""), opt?.label ?? String(opt?.value ?? "")]
    )
  );

  const {
    MenuProps: incomingMenuProps,
    PaperProps: incomingPaperProps,
    menuProps: incomingMenuPropsLower,
    paperProps: incomingPaperPropsLower,
    ...selectPropsRest
  } = selectProps || {};

  const mergedPaperProps = {
    ...(incomingPaperProps || {}),
    ...(incomingMenuProps?.PaperProps || {}),
    ...(menuProps?.PaperProps || {}),
  };
  mergedPaperProps.sx = {
    ...APP_SELECT_MENU_PAPER_SX,
    ...(mergedPaperProps.sx || {}),
    ...(incomingMenuProps?.PaperProps?.sx || {}),
    ...(incomingPaperProps?.sx || {}),
    ...(menuProps?.PaperProps?.sx || {}),
    ...menuPaperSx,
  };

  const {
    PaperProps: _mp1,
    paperProps: _mp2,
    slotProps: incomingMenuSlotProps,
    ...cleanMenuProps
  } = menuProps || {};
  const {
    PaperProps: _imp1,
    paperProps: _imp2,
    slotProps: incomingDirectSlotProps,
    ...cleanIncomingMenuProps
  } = incomingMenuProps || {};

  const finalMenuProps = {
    ...DROPDOWN_MENU_PROPS,
    ...cleanIncomingMenuProps,
    ...cleanMenuProps,
    slotProps: {
      paper: mergedPaperProps,
      ...(incomingMenuSlotProps || {}),
      ...(incomingDirectSlotProps || {}),
    },
  };

  return (
    <FormControl
      size={sizeConfig.formControlSize}
      fullWidth={fullWidth}
      disabled={disabled}
      className={`app-select ${className}`}
      sx={{ minWidth, maxWidth, verticalAlign: "middle", ...sx }}
    >
      <MuiSelect
        {...(value !== undefined ? { value: value ?? "" } : { defaultValue: initialValue })}
        IconComponent={ChevronDown}
        inputProps={{ ...inputProps, ...(ariaLabel ? { "aria-label": ariaLabel } : {}) }}
        SelectDisplayProps={{ id, "data-modal-initial-focus": initialFocus, ...SelectDisplayProps }}
        onChange={onChange}
        displayEmpty
        {...selectPropsRest}
        renderValue={(selected) => {
          const normalized = String(selected ?? "");
          if (!normalized && placeholder !== null) {
            return <span style={{ color: "var(--ds-text-muted, #94a3b8)" }}>{placeholder}</span>;
          }
          return labelByValue.get(normalized) ?? normalized;
        }}
        sx={{
          ...APP_SELECT_INPUT_SX,
          minHeight: sizeConfig.minHeight,
          fontSize: sizeConfig.fontSize,
          "& .MuiSelect-select": {
            py: sizeConfig.selectPaddingY,
            pr: "34px",
            pl: sizeConfig.selectPaddingX,
            display: "block",
          },
          ...selectSx,
        }}
        MenuProps={finalMenuProps}
      >
        {placeholder !== null && (
          <MenuItem value="">
            <DropdownOption>{placeholder}</DropdownOption>
          </MenuItem>
        )}
        {options.map((opt) => {
          if (typeof opt === "string" || typeof opt === "number") {
            return (
              <MenuItem key={String(opt)} value={opt}>
                <DropdownOption>{String(opt)}</DropdownOption>
              </MenuItem>
            );
          }
          const optionValue = opt?.value ?? "";
          const optionLabel = opt?.label ?? String(optionValue);
          const optionDisabled = Boolean(opt?.disabled);
          return (
            <MenuItem key={String(optionValue)} value={optionValue} disabled={optionDisabled}>
              <DropdownOption>{optionLabel}</DropdownOption>
            </MenuItem>
          );
        })}
      </MuiSelect>
    </FormControl>
  );
}

export function SearchableSelect({
  value,
  onChange,
  options = [],
  placeholder = "-- Select --",
  className = "",
  disabled = false,
  size = "md",
  fullWidth = true,
  searchPlaceholder = "Search options...",
}) {
  const [search, setSearch] = useState("");
  const [menuWidth, setMenuWidth] = useState(null);
  const containerRef = useRef(null);
  const sizeConfig = resolveSelectSize(size);

  const handleOpen = () => {
    if (containerRef.current) {
      setMenuWidth(containerRef.current.clientWidth);
    }
  };

  const filteredOptions = useMemo(() => {
    if (!search.trim()) return options;
    const term = search.toLowerCase();
    return options.filter((opt) => {
      const label = typeof opt === "object" ? opt?.label || opt?.value : String(opt);
      const sub = typeof opt === "object" && opt?.subText ? String(opt.subText) : "";
      return String(label).toLowerCase().includes(term) || sub.toLowerCase().includes(term);
    });
  }, [options, search]);

  const selectedOption = useMemo(() => {
    const normValue = String(value ?? "");
    return options.find((opt) => String(typeof opt === "object" ? opt?.value : opt) === normValue);
  }, [options, value]);

  const selectedLabel = useMemo(() => {
    if (!selectedOption) return placeholder;
    return typeof selectedOption === "object" ? selectedOption.label || selectedOption.value : String(selectedOption);
  }, [selectedOption, placeholder]);

  const handleSelectChange = (e) => {
    onChange?.(e);
    setSearch("");
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      const popover = e.currentTarget.closest(".MuiPaper-root");
      if (popover) {
        const firstOption = popover.querySelector('[role="option"]:not([aria-disabled="true"])');
        if (firstOption) {
          firstOption.focus();
        }
      }
    }
  };

  const matchedOptionValue = selectedOption ? (typeof selectedOption === "object" ? selectedOption.value : selectedOption) : "";

  return (
    <FormControl
      ref={containerRef}
      size={sizeConfig.formControlSize}
      fullWidth={fullWidth}
      disabled={disabled}
      className={className}
      style={{ boxSizing: "border-box", width: fullWidth ? "100%" : "auto" }}
    >
      <MuiSelect
        IconComponent={ChevronDown}
        value={filteredOptions.includes(selectedOption) ? matchedOptionValue : ""}
        onChange={handleSelectChange}
        displayEmpty
        onOpen={handleOpen}
        onClose={() => setSearch("")}
        renderValue={() => (
          <span style={{ color: (value !== "" && value !== null && value !== undefined) ? "var(--ds-text, #0f172a)" : "var(--ds-text-muted, #64748b)", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {selectedLabel}
          </span>
        )}
        sx={{
          ...APP_SELECT_INPUT_SX,
          minHeight: sizeConfig.minHeight,
          fontSize: sizeConfig.fontSize,
          width: "100%",
          boxSizing: "border-box",
          "& .MuiSelect-select": {
            py: sizeConfig.selectPaddingY,
            pr: "34px",
            pl: sizeConfig.selectPaddingX,
            display: "flex",
            alignItems: "center",
            boxSizing: "border-box",
            width: "100%",
          },
          "& .MuiSvgIcon-root": { color: "var(--ds-text-muted, #64748b)" },
        }}
        MenuProps={{
          ...DROPDOWN_MENU_PROPS,
          autoFocus: false,
          slotProps: {
            paper: {
              style: {
                width: menuWidth ? `${menuWidth}px` : "100%",
                minWidth: menuWidth ? `${menuWidth}px` : "100%",
                boxSizing: "border-box",
              },
              sx: {
                ...APP_SELECT_MENU_PAPER_SX,
                overflowX: "hidden",
                overflowY: "auto",
                boxSizing: "border-box",
              },
            },
          },
        }}
      >
        {/* Search Header Bar */}
        <div
          style={{
            padding: "8px 10px",
            position: "sticky",
            top: 0,
            zIndex: 20,
            backgroundColor: "var(--ds-surface-elevated, #ffffff)",
            borderBottom: "1px solid var(--ds-border, #e2e8f0)",
            boxShadow: "0 2px 8px rgba(0, 0, 0, 0.05)",
            boxSizing: "border-box",
            width: "100%",
          }}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => { if (e.key !== "Escape" && e.key !== "Tab") e.stopPropagation(); }}
        >
          <div style={{ position: "relative", display: "flex", alignItems: "center", width: "100%", minWidth: 0, boxSizing: "border-box" }}>
            <svg
              style={{
                position: "absolute",
                left: "10px",
                width: "15px",
                height: "15px",
                color: "var(--ds-primary, #4f46e5)",
                pointerEvents: "none",
                flexShrink: 0,
              }}
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder={searchPlaceholder}
              aria-label={searchPlaceholder}
              autoFocus
              style={{
                width: "100%",
                minWidth: 0,
                boxSizing: "border-box",
                paddingLeft: "34px",
                paddingRight: search ? "30px" : "12px",
                paddingTop: "7px",
                paddingBottom: "7px",
                fontSize: "12px",
                fontWeight: 600,
                borderRadius: "8px",
                backgroundColor: "var(--ds-surface-field, #f8fafc)",
                border: "1.5px solid var(--ds-primary, #6366f1)",
                color: "var(--ds-text, #0f172a)",
                outline: "none",
                boxShadow: "0 0 0 3px rgba(99, 102, 241, 0.15)",
                textOverflow: "ellipsis",
              }}
            />
            {search && (
              <button
                type="button"
                aria-label="Clear option search"
                onClick={() => setSearch("")}
                style={{
                  position: "absolute",
                  right: "8px",
                  background: "var(--ds-border-muted, #e2e8f0)",
                  border: "none",
                  borderRadius: "50%",
                  width: "18px",
                  height: "18px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "var(--ds-text-secondary, #475569)",
                  cursor: "pointer",
                  fontSize: "11px",
                  fontWeight: "bold",
                  flexShrink: 0,
                }}
              >
                <X size={11} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {placeholder && !filteredOptions.some((opt) => (typeof opt === "object" ? opt?.value : opt) === "") && (
          <MenuItem value="" style={{ color: "var(--ds-text-muted, #64748b)", fontStyle: "italic", fontSize: "12px" }}>
            <DropdownOption>{placeholder}</DropdownOption>
          </MenuItem>
        )}

        {filteredOptions.length === 0 ? (
          <MenuItem disabled style={{ fontSize: "12px", color: "var(--ds-text-muted, #94a3b8)", justifyContent: "center", paddingBlock: "16px" }}>
            No matching options found
          </MenuItem>
        ) : (
          filteredOptions.map((opt) => {
            const optVal = typeof opt === "object" ? opt?.value : opt;
            const optLabel = typeof opt === "object" ? opt?.label || opt?.value : String(opt);
            const optDisabled = Boolean(opt?.disabled);
            const customRender = typeof opt === "object" ? opt?.customRender : null;
            return (
              <MenuItem key={String(optVal)} value={optVal} disabled={optDisabled}>
                <DropdownOption>{customRender ?? optLabel}</DropdownOption>
              </MenuItem>
            );
          })
        )}
      </MuiSelect>
    </FormControl>
  );
}

