import { useRef, useState } from "react";
import type { TransportJobDetail } from "../lib/transport-types";

/** Runs one API action at a time and reports its error (the server's message). */
export function useJobAction(onChange: (job: TransportJobDetail) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A ref, not the state: two taps in the same frame both still see busy === false.
  const lock = useRef(false);
  async function run(action: () => Promise<TransportJobDetail>) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      onChange(await action());
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run, setError };
}
