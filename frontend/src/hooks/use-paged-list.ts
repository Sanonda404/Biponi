import { useState } from "react";
import { useLiveResource } from "./use-live-resource";
import type { Page } from "../lib/payment-types";

/** A filtered, paged admin list that refreshes every 30 s and after each action. */
export function usePagedList<T>(
  name: string,
  load: (filters: { status?: string; page: number }, signal: AbortSignal) => Promise<Page<T>>,
  initialStatus: string | null,
) {
  const [status, setStatus] = useState<string | null>(initialStatus);
  const [page, setPage] = useState(1);
  const resource = useLiveResource(`${name}:${status ?? "all"}:${page}`, (signal) => load({ status: status ?? undefined, page }, signal), {
    pollMs: 30_000,
  });
  return {
    status,
    setStatus: (next: string | null) => {
      setStatus(next);
      setPage(1);
    },
    page,
    setPage,
    resource,
  };
}
