import { useState } from "react";
import type { TransportJobDetail } from "../lib/transport-types";

/** Runs one API action at a time and reports its error (the server's message). */
export function useJobAction(onChange: (job: TransportJobDetail) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(action: () => Promise<TransportJobDetail>) {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      onChange(await action());
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run, setError };
}
