import { useState } from "react";
import { MenuItem } from "@mui/material";
import { Button } from "../../components/UI";
import { ActionDropdown } from "../../components/Dropdown";

export default function InventoryExport({ onCsv, onPdf, disabled = false }) {
  const [anchor, setAnchor] = useState(null);

  const run = (action) => {
    setAnchor(null);
    action();
  };

  return (
    <>
      <Button type="button" size="sm" variant="secondary" disabled={disabled} aria-haspopup="menu"
        aria-expanded={Boolean(anchor)} onClick={(event) => setAnchor(event.currentTarget)}>
        Export
      </Button>
      <ActionDropdown anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}>
        <MenuItem onClick={() => run(onCsv)}>CSV</MenuItem>
        <MenuItem onClick={() => run(onPdf)}>PDF</MenuItem>
      </ActionDropdown>
    </>
  );
}
