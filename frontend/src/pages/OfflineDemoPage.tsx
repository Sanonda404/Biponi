import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Bot,
  Delete,
  Phone,
  PhoneOff,
  Sprout,
} from "lucide-react";
import { VoiceAssistant } from "../components/voice-assistant";

const TEST_DIAL_NUMBER = "90457";

export function OfflineDemoPage() {
  const [number, setNumber] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");
  const connectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (connectTimerRef.current !== null) {
        window.clearTimeout(connectTimerRef.current);
      }
    };
  }, []);

  function finishConnection() {
    setConnecting(false);
    document
      .querySelector<HTMLButtonElement>(".assistant-launcher")
      ?.click();
  }

  function dial() {
    if (number !== TEST_DIAL_NUMBER) {
      setError(`সঠিক নম্বর নয়। টেস্ট নম্বর ${TEST_DIAL_NUMBER} ডায়াল করুন।`);
      return;
    }

    setError("");
    setConnecting(true);

    if (connectTimerRef.current !== null) {
      window.clearTimeout(connectTimerRef.current);
    }
    connectTimerRef.current = window.setTimeout(finishConnection, 1300);
  }

  function endCall() {
    if (connectTimerRef.current !== null) {
      window.clearTimeout(connectTimerRef.current);
      connectTimerRef.current = null;
    }
    setConnecting(false);
    setNumber("");
    setError("");
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8 animate-page-in">
      <VoiceAssistant role="farmer" />

      <div className="space-y-2 text-center">
        <h1 className="font-display text-2xl font-bold text-foreground sm:text-3xl">
          অফলাইন ডেমো
        </h1>
        <p className="text-sm text-muted-foreground">
          বাটন ফোন থেকে সহচরীর সঙ্গে যোগাযোগের ডেমো (Offline keypad assistant demo)
        </p>

        <div className="mx-auto flex max-w-md flex-wrap items-center justify-center gap-2 rounded-2xl border bg-card px-4 py-3 text-sm shadow-soft">
          <span className="text-muted-foreground">টেস্ট নম্বর (Test number):</span>
          <span className="rounded-lg bg-secondary px-2.5 py-1 font-mono text-base font-extrabold tracking-widest text-secondary-foreground tabular">
            {TEST_DIAL_NUMBER}
          </span>
          <button
            type="button"
            disabled={connecting || number === TEST_DIAL_NUMBER}
            onClick={() => {
              setNumber(TEST_DIAL_NUMBER);
              setError("");
            }}
            className="rounded-lg border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-bold text-primary transition-colors hover:bg-primary/20 disabled:opacity-50"
          >
            নম্বর বসান
          </button>
        </div>
      </div>

      <div className="mx-auto max-w-xs rounded-[2rem] border-4 border-zinc-700 bg-zinc-900 p-5 shadow-raised">
        <div className="mb-5 rounded-xl bg-secondary p-4 text-center">
          <p className="mb-1 text-[11px] font-bold uppercase tracking-wider text-secondary-foreground">
            BIPONI MOBILE · TEST: {TEST_DIAL_NUMBER}
          </p>

          <div className="min-h-10 text-3xl font-bold tracking-widest text-foreground tabular">
            {number || "০"}
          </div>

          {error && (
            <p role="alert" className="mt-2 text-xs font-semibold text-destructive">
              {error}
            </p>
          )}

          {connecting && (
            <p className="mt-2 text-xs font-semibold text-primary">
              সহচরীর সঙ্গে সংযোগ হচ্ছে...
            </p>
          )}
        </div>

        <div className="grid grid-cols-3 gap-3">
          {"123456789*0#".split("").map((digit) => (
            <button
              key={digit}
              type="button"
              disabled={connecting || number.length >= 12}
              onClick={() => {
                setNumber((old) => old + digit);
                setError("");
              }}
              className="h-12 rounded-full bg-zinc-700 text-xl font-bold text-white transition-colors hover:bg-zinc-600 active:bg-zinc-500 disabled:opacity-50"
            >
              {digit}
            </button>
          ))}
        </div>

        <div className="mt-5 flex justify-center gap-5">
          <button
            type="button"
            disabled={connecting}
            onClick={() => {
              setNumber((old) => old.slice(0, -1));
              setError("");
            }}
            className="rounded-full bg-zinc-600 p-4 text-white transition-colors hover:bg-zinc-500 disabled:opacity-50"
            aria-label="Backspace"
          >
            <Delete />
          </button>

          <button
            type="button"
            onClick={dial}
            disabled={connecting}
            className="rounded-full bg-primary p-4 text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            aria-label="Call"
          >
            <Phone />
          </button>

          <button
            type="button"
            onClick={endCall}
            className="rounded-full bg-destructive p-4 text-destructive-foreground transition-colors hover:bg-destructive/90"
            aria-label="End call"
          >
            <PhoneOff />
          </button>
        </div>
      </div>

      <div className="relative flex items-center justify-between rounded-2xl border bg-card p-8 shadow-soft">
        <div className="flex flex-col items-center gap-2">
          <Sprout className="size-12 text-primary" />
          <span className="text-sm font-semibold">কৃষক</span>
        </div>

        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          {connecting && (
            <ArrowRight
              className="size-8 text-primary"
              style={{
                animation: "demo-arrow 1.2s ease-in-out forwards",
              }}
            />
          )}
        </div>

        <div className="flex flex-col items-center gap-2">
          <Bot className="size-12 text-clay" />
          <span className="text-sm font-semibold">সহচরী AI</span>
        </div>
      </div>

      <style>{`
        @keyframes demo-arrow {
          from {
            transform: translateX(-90px);
          }
          to {
            transform: translateX(90px);
          }
        }
      `}</style>
    </div>
  );
}