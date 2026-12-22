import { useEffect, useState } from "react";
import { API_BASE_URL } from "../lib/api";

const DEBOUNCE_MS = 2_000;
const PING_URL = `${API_BASE_URL}/health`;
const PING_TIMEOUT_MS = 5_000;

export function useNetworkStatus({ ping = false, pingInterval = 30_000 } = {}) {
  const [status, setStatus] = useState(() => ({
    isOnline: navigator.onLine,
    lastOnlineAt: navigator.onLine ? new Date() : null,
    lastOfflineAt: navigator.onLine ? null : new Date(),
  }));

  useEffect(() => {
    let timer;
    let controller;
    let active = true;

    function applyStatus(isOnline) {
      const timestamp = new Date();
      setStatus((previous) => {
        if (previous.isOnline === isOnline) return previous;
        const timestampKey = isOnline ? "lastOnlineAt" : "lastOfflineAt";
        return { ...previous, isOnline, [timestampKey]: timestamp };
      });
    }

    // Desktop POS checks its local API even when Windows has no network.
    if (ping) {
      async function poll() {
        controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), PING_TIMEOUT_MS);
        let reachable = false;
        try {
          const response = await fetch(PING_URL, { signal: controller.signal, cache: "no-store" });
          reachable = response.ok;
        } catch {
          // A failed or timed-out health check marks the API unreachable.
        } finally {
          clearTimeout(timeout);
        }
        if (!active) return;
        applyStatus(reachable);
        timer = setTimeout(poll, pingInterval);
      }

      poll();
      return () => {
        active = false;
        clearTimeout(timer);
        controller.abort();
      };
    }

    function handleOnline() {
      clearTimeout(timer);
      applyStatus(true);
    }

    function handleOffline() {
      clearTimeout(timer);
      timer = setTimeout(() => applyStatus(false), DEBOUNCE_MS);
    }

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [ping, pingInterval]);

  return status;
}
