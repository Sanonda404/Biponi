import { useCallback, useEffect, useRef, useState } from "react";
import type { Resource } from "./use-api-resource";

export interface LiveResource<T> {
  state: Resource<T>;
  /** Load again showing the loading state (e.g. "Try again"). */
  reload: () => void;
  /** Load again quietly, keeping what is on screen (after a 409, or on demand). */
  refresh: () => void;
  /** Replace the data with a server response (e.g. the thread an action returned). */
  setData: (data: T) => void;
}

/**
 * Like useApiResource, plus quiet refreshes: every `pollMs` while the page is visible
 * (spec C5: negotiation pages every 15 s, dashboards every 60 s). A failed quiet refresh
 * keeps the data already shown. A new key cancels everything from the previous key.
 */
export function useLiveResource<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  { pollMs }: { pollMs?: number } = {},
): LiveResource<T> {
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });

  const [attempt, setAttempt] = useState(0);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<Resource<T>>({ status: "loading" });

  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    setState({ status: "loading" });
    loadRef.current(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ status: "success", data });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState({ status: "error", error: error instanceof Error ? error : new Error(String(error)) });
      },
    );
    return () => controller.abort();
  }, [key, attempt]);

  // Quiet refreshes: never show the loading state, never replace data with an error.
  useEffect(() => {
    if (key === null || tick === 0) return;
    const controller = new AbortController();
    loadRef.current(controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setState({ status: "success", data });
      },
      () => undefined,
    );
    return () => controller.abort();
  }, [key, tick]);

  useEffect(() => {
    if (key === null || !pollMs) return;
    const timer = setInterval(() => {
      if (typeof document === "undefined" || document.visibilityState === "visible") setTick((n) => n + 1);
    }, pollMs);
    return () => clearInterval(timer);
  }, [key, pollMs]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  const setData = useCallback((data: T) => setState({ status: "success", data }), []);
  return { state, reload, refresh, setData };
}
