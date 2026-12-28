import { EmptyState } from "./UI";
import { Card, CardContent, Table, TableBody, TableCell, TableContainer, TableHead, TableRow } from "@mui/material";

export function AppCard({ title, actions = null, children, sx = {}, contentSx = {} }) {
  return (
    <Card
      elevation={0}
      sx={{
        borderRadius: "14px",
        border: "1px solid var(--border-default)",
        background: "var(--surface-card)",
        color: "var(--text-primary)",
        ...sx,
      }}
    >
      <CardContent sx={{ p: 2, "&:last-child": { pb: 2 }, ...contentSx }}>
        {(title || actions) && (
          <div className="mb-3 flex items-center justify-between gap-2">
            {title ? <h3 className="text-sm font-semibold text-token-text-primary">{title}</h3> : <span />}
            {actions}
          </div>
        )}
        {children}
      </CardContent>
    </Card>
  );
}

export function StickyTable({
  columns,
  rows,
  rowKey = "id",
  maxHeight = 560,
  fillHeight = false,
  emptyText = "Nothing here yet",
  size = "small",
  containerSx = {},
  tableSx = {},
  onRowClick = null,
}) {
  return (
    <TableContainer
      sx={{
        maxHeight: fillHeight ? "100%" : maxHeight,
        height: fillHeight ? "100%" : "auto",
        ...(fillHeight ? { flex: 1, minHeight: 0 } : {}),
        overflowX: "auto",
        overflowY: "auto",
        overscrollBehavior: "contain",
        borderRadius: "14px",
        border: "1px solid var(--border-default)",
        background: "var(--surface-card)",
        ...containerSx,
      }}
      className="custom-scrollbar"
    >
      <Table stickyHeader size={size} sx={{ fontVariantNumeric: "tabular-nums", ...tableSx }}>
        <TableHead>
          <TableRow>
            {columns.map((col) => (
              <TableCell
                key={col.key}
                align={col.align || "left"}
                sx={{
                  bgcolor: "var(--surface-card)",
                  color: "var(--text-muted)",
                  borderBottom: "1px solid var(--border-default)",
                  fontSize: "11px",
                  textTransform: "uppercase",
                  letterSpacing: "0.06em",
                  fontWeight: 600,
                  py: 1.25,
                  px: 1.75,
                  ...(col.sx || {}),
                }}
              >
                {col.label}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.length === 0 && (
            <TableRow>
              <TableCell colSpan={columns.length} sx={{ p: 1.5, border: 0 }}>
                <EmptyState compact title={emptyText} text="" />
              </TableCell>
            </TableRow>
          )}
          {rows.map((row, idx) => (
            <TableRow
              key={typeof rowKey === "function" ? rowKey(row, idx) : row[rowKey] ?? idx}
              hover
              onClick={(e) => {
                if (e.target.closest("button, a, input, select, label")) return;
                if (onRowClick) onRowClick(row, idx);
              }}
              sx={{
                cursor: onRowClick ? "pointer" : "default",
                transition: "background-color 140ms var(--ease-out)",
                "& td": {
                  borderBottom: "1px solid var(--border-subtle)",
                  color: "var(--text-secondary)",
                  py: 1.2,
                  px: 1.75,
                },
                "&:hover": onRowClick ? { backgroundColor: "var(--brand-subtle) !important" } : {},
              }}
            >
              {columns.map((col) => (
                <TableCell key={`${col.key}-${idx}`} align={col.align || "left"} sx={col.cellSx || {}}>
                  {col.render ? col.render(row, idx) : row[col.key]}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableContainer>
  );
}
