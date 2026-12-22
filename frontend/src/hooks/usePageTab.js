import { useCallback } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * The open subpage, kept in the address as `?tab=` so the side panel can link to it.
 * An unknown or missing name opens `fallback`.
 */
export function usePageTab(tabs, fallback = tabs[0]) {
  const [params, setParams] = useSearchParams();
  const asked = params.get("tab");
  const tab = tabs.includes(asked) ? asked : fallback;
  const setTab = useCallback(
    (next) => setParams(next === fallback ? {} : { tab: next }),
    [fallback, setParams],
  );
  return [tab, setTab];
}

export default usePageTab;
