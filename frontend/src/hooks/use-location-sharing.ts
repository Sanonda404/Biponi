import { useEffect, useRef, useState } from "react";
import { ApiError } from "../lib/api";
import { trackingApi } from "../lib/tracking-api";
import { geolocationMessage, sendDecision, type SentFix } from "../lib/tracking-format";

export interface SharingState {
  /** The browser is watching the position (only while sharing is active). */
  watching: boolean;
  lastSentAt: number | null;
  accuracy: number | null;
  error: string | null;
  /** The server refused further positions (delivery ended, or not the assigned driver). */
  ended: boolean;
}

const supported = () => typeof navigator !== "undefined" && "geolocation" in navigator;

/**
 * While `active`, watch this device's position and send it for `jobId` (at most every 15 s,
 * or after moving 50 m). Nothing is watched or sent otherwise: the driver starts, pauses and
 * stops sharing explicitly. Browsers usually stop reporting when the page is in the
 * background or the phone is locked, so the page must stay open while driving.
 */
export function useLocationSharing(
  jobId: string,
  active: boolean,
  minReportSeconds: number,
  onServerChange: () => void,
): SharingState {
  const [state, setState] = useState<SharingState>({ watching: false, lastSentAt: null, accuracy: null, error: null, ended: false });
  const last = useRef<SentFix | null>(null);
  const blockedUntil = useRef(0);
  const sending = useRef(false);
  const changed = useRef(onServerChange);
  useEffect(() => {
    changed.current = onServerChange;
  });

  useEffect(() => {
    if (!active) {
      setState((s) => ({ ...s, watching: false }));
      return;
    }
    if (!supported()) {
      setState((s) => ({ ...s, watching: false, error: "This browser cannot share its location." }));
      return;
    }
    let stopped = false;
    setState((s) => ({ ...s, watching: true, error: null, ended: false }));

    const watchId = navigator.geolocation.watchPosition(
      (position) => {
        if (stopped) return;
        const fix = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: Number.isFinite(position.coords.accuracy) ? position.coords.accuracy : null,
        };
        const now = Date.now();
        setState((s) => ({ ...s, accuracy: fix.accuracy, error: null }));
        const decision = sendDecision(fix, last.current, now, blockedUntil.current);
        if (decision === "outside") {
          setState((s) => ({ ...s, error: "Your position is outside Bangladesh, so it is not shared." }));
          return;
        }
        if (decision !== "send" || sending.current) return;
        sending.current = true;
        trackingApi
          .report(jobId, {
            lat: Number(fix.lat.toFixed(6)),
            lng: Number(fix.lng.toFixed(6)),
            accuracy_m: fix.accuracy === null ? null : Math.round(fix.accuracy * 10) / 10,
          })
          .then(
            (ack) => {
              last.current = { at: now, position: fix };
              blockedUntil.current = now + ack.next_report_after_seconds * 1000;
              if (!stopped) setState((s) => ({ ...s, lastSentAt: now }));
            },
            (error: unknown) => {
              if (stopped) return;
              if (error instanceof ApiError && error.status === 429) {
                blockedUntil.current = Date.now() + minReportSeconds * 1000;
              } else if (error instanceof ApiError && [403, 404, 409].includes(error.status)) {
                stopped = true;
                navigator.geolocation.clearWatch(watchId);
                setState((s) => ({ ...s, watching: false, ended: true, error: error.message }));
                changed.current();
              } else {
                setState((s) => ({ ...s, error: "Could not send your position. Retrying." }));
              }
            },
          )
          .finally(() => {
            sending.current = false;
          });
      },
      (error) => {
        if (!stopped) setState((s) => ({ ...s, error: geolocationMessage(error.code) }));
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 30_000 },
    );
    return () => {
      stopped = true;
      navigator.geolocation.clearWatch(watchId);
    };
  }, [active, jobId, minReportSeconds]);

  return state;
}
