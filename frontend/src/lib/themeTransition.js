import { flushSync } from "react-dom";

export function switchThemeWithRipple(trigger, switchTheme) {
  const root = document.documentElement;
  if (root.classList.contains("app-theme-transition")) return;

  if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    switchTheme();
    return;
  }

  const button = trigger.getBoundingClientRect();
  const x = button.left + button.width / 2;
  const y = button.top + button.height / 2;
  const radius = Math.ceil(Math.hypot(
    Math.max(x, root.clientWidth - x),
    Math.max(y, root.clientHeight - y),
  ));

  root.style.setProperty("--app-theme-origin", `${x}px ${y}px`);
  root.style.setProperty("--app-theme-radius", `${radius}px`);
  root.classList.add("app-theme-transition");

  const transition = document.startViewTransition(() => flushSync(switchTheme));
  const cleanup = () => {
    root.classList.remove("app-theme-transition");
    root.style.removeProperty("--app-theme-origin");
    root.style.removeProperty("--app-theme-radius");
  };
  transition.finished.then(cleanup, cleanup);
}
