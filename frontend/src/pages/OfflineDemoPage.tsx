
import { useState } from "react";
import {
  ArrowRight,
  Backspace,
  Bot,
  Phone,
  PhoneOff,
  Sprout,
} from "lucide-react";
import { VoiceAssistant } from "../components/voice-assistant";

export function OfflineDemoPage() {
  const [number, setNumber] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState("");

  function dial() {
    if (number !== "90457") {
      setError("সঠিক নম্বর নয়। আবার চেষ্টা করুন।");
      return;
    }

    setError("");
    setConnecting(true);
  }

  function finishConnection() {
    setConnecting(false);

    document
      .querySelector<HTMLButtonElement>(".assistant-launcher")
      ?.click();
  }

  function endCall() {
    setConnecting(false);
    setNumber("");
    setError("");
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <VoiceAssistant role="farmer" />

      <div className="text-center">
        <h1 className="text-2xl font-bold">অফলাইন ডেমো</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          বাটন ফোন থেকে সহচরীর সঙ্গে যোগাযোগের ডেমো
        </p>
      </div>

      <div className="mx-auto max-w-xs rounded-[2rem] border-4 border-zinc-700 bg-zinc-900 p-5 shadow-xl">
        <div className="mb-5 rounded-lg bg-green-100 p-4 text-center">
          <p className="mb-2 text-xs text-green-800">
            BIPONI MOBILE
          </p>

          <div className="min-h-10 text-3xl font-bold tracking-widest text-green-950">
            {number || "০"}
          </div>

          {error && (
            <p className="mt-2 text-xs text-red-600">{error}</p>
          )}

          {connecting && (
            <p className="mt-2 text-xs font-semibold text-green-800">
              সহচরীর সঙ্গে সংযোগ হচ্ছে...
            </p>
          )}
        </div>

        <div className="grid grid-cols-3 gap-3">
          {"123456789*0#".split("").map((digit) => (
            <button
              key={digit}
              disabled={connecting || number.length >= 12}
              onClick={() => {
                setNumber((old) => old + digit);
                setError("");
              }}
              className="h-12 rounded-full bg-zinc-700 text-xl font-bold text-white active:bg-zinc-500"
            >
              {digit}
            </button>
          ))}
        </div>

        <div className="mt-5 flex justify-center gap-5">
          <button
            onClick={() => {
              setNumber((old) => old.slice(0, -1));
              setError("");
            }}
            className="rounded-full bg-zinc-600 p-4 text-white"
            aria-label="Backspace"
          >
            <Backspace />
          </button>

          <button
            onClick={dial}
            disabled={connecting}
            className="rounded-full bg-green-600 p-4 text-white"
            aria-label="Call"
          >
            <Phone />
          </button>

          <button
            onClick={endCall}
            className="rounded-full bg-red-600 p-4 text-white"
            aria-label="End call"
          >
            <PhoneOff />
          </button>
        </div>
      </div>

      <div className="relative flex items-center justify-between rounded-2xl border bg-card p-8">
        <div className="flex flex-col items-center gap-2">
          <Sprout className="size-12 text-green-600" />
          <span className="text-sm font-semibold">কৃষক</span>
        </div>

        <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          {connecting && (
            <ArrowRight
              className="size-8 text-green-600"
              style={{
                animation: "demo-arrow 1.2s ease-in-out forwards",
              }}
              onAnimationEnd={finishConnection}
            />
          )}
        </div>

        <div className="flex flex-col items-center gap-2">
          <Bot className="size-12 text-primary" />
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
