import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import { findNavPage } from "../config/navigation";

/** Main pages in the side panel, with the open page's subpages underneath it. */
export default function SidebarNav({ sections, collapsed, badges = {}, onExpand, onNavigate }) {
  const { pathname, search } = useLocation();
  const current = findNavPage(pathname, search);
  const currentItem = current?.item.id;
  const [openItem, setOpenItem] = useState(currentItem);


  useEffect(() => setOpenItem(currentItem), [currentItem]);
  useEffect(() => {
    // A newly opened list can start below the fold, so bring it into view.
    const list = openItem && document.getElementById(`nav-${openItem}`);
    if (!list || list.hidden) return;
    list.lastElementChild?.scrollIntoView({ block: "nearest" });
    list.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [openItem, current?.to]);

  return (
    <nav aria-label="Workspace" className={`es-nav ${collapsed ? "is-collapsed scrollbar-hidden" : "custom-scrollbar"}`}>
      {sections.map((section) => (
        <div key={section.id} className="es-nav-section">
          {section.label && !collapsed && <p className="es-nav-heading">{section.label}</p>}
          {section.label && collapsed && <span className="es-nav-rule" aria-hidden="true" />}
          {section.items.map((item) => {
            const Icon = item.icon;
            const active = currentItem === item.id;
            const badge = badges[item.id];
            const label = collapsed ? { "aria-label": item.label, title: item.label } : {};

            if (!item.children) {
              return (
                <Link key={item.id} to={item.to} className="es-nav-item" aria-current={active ? "page" : undefined}
                  onClick={onNavigate} {...label}>
                  <Icon size={18} aria-hidden="true" />
                  {!collapsed && <span className="es-nav-label">{item.label}</span>}
                  {badge > 0 && <span className="es-nav-badge" aria-label={`${badge} waiting`}>{collapsed ? "" : badge}</span>}
                </Link>
              );
            }

            const open = !collapsed && openItem === item.id;
            const listId = `nav-${item.id}`;
            return (
              <div key={item.id}>
                <button type="button" className="es-nav-item" data-active={active || undefined}
                  aria-expanded={open} aria-controls={listId} {...label}
                  onClick={() => {
                    if (collapsed) {
                      onExpand();
                      setOpenItem(item.id);
                    } else {
                      setOpenItem(open ? null : item.id);
                    }
                  }}>
                  <Icon size={18} aria-hidden="true" />
                  {!collapsed && <span className="es-nav-label">{item.label}</span>}
                  {!collapsed && <ChevronDown size={15} className="es-nav-chevron" aria-hidden="true" />}
                </button>
                <ul id={listId} hidden={!open} className="es-nav-sub">
                  {item.children.map((page) => (
                    <li key={page.to}>
                      <Link to={page.to} aria-current={current?.to === page.to ? "page" : undefined} onClick={onNavigate}>
                        {page.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
