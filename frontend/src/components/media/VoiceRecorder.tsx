import { useEffect, useRef, useState } from "react";
import { Loader2, Mic, Send, Square, Trash2 } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { VoicePlayer } from "./MediaViewer";
import {
  VOICE_TEXT,
  audioFileName,
  formatDuration,
  microphoneError,
  pickRecorderType,
  recordingSupport,
} from "../../lib/media-rules";

export interface VoiceClip {
  blob: Blob;
  type: string;
  fileName: string;
  duration: number;
}

type Phase = "idle" | "asking" | "recording" | "preview";

/**
 * Record a voice message: the microphone is asked for only when the person presses the
 * microphone button (never when the chat opens). Shows a recording indicator and the time;
 * stop -> listen -> discard or send. Unsupported browsers and refused permission get a clear
 * message, and typing keeps working.
 */
export function VoiceRecorder({
  maxSeconds,
  disabled,
  sending,
  onSend,
  onError,
  onActive,
}: {
  maxSeconds: number;
  disabled?: boolean;
  sending?: boolean;
  onSend: (clip: VoiceClip) => void;
  onError: (message: string | null) => void;
  /** True while recording or previewing (the composer then gives the recorder the row). */
  onActive?: (active: boolean) => void;
}) {
  const { t } = useLanguage();
  const [phase, setPhase] = useState<Phase>("idle");
  const active = phase === "recording" || phase === "preview";
  useEffect(() => {
    onActive?.(active);
  }, [active, onActive]);
  const [elapsed, setElapsed] = useState(0);
  const [clip, setClip] = useState<(VoiceClip & { url: string }) | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const started = useRef(0);
  const timer = useRef<number | null>(null);

  const stopTracks = () => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
  };

  // Leaving the chat stops the microphone and frees the preview.
  useEffect(() => () => {
    if (recorder.current && recorder.current.state !== "inactive") recorder.current.stop();
    stopTracks();
  }, []);
  useEffect(() => () => {
    if (clip) URL.revokeObjectURL(clip.url);
  }, [clip]);

  async function start() {
    onError(null);
    const unsupported = recordingSupport({
      isSecureContext: typeof window !== "undefined" ? window.isSecureContext : undefined,
      hasGetUserMedia: typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia,
      hasMediaRecorder: typeof MediaRecorder !== "undefined",
    });
    if (unsupported) {
      onError(unsupported);
      return;
    }
    const type = pickRecorderType(MediaRecorder.isTypeSupported?.bind(MediaRecorder));
    setPhase("asking");
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      setPhase("idle");
      onError(microphoneError(error));
      return;
    }
    try {
      const rec = type ? new MediaRecorder(stream.current, { mimeType: type }) : new MediaRecorder(stream.current);
      chunks.current = [];
      rec.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.current.push(event.data);
      };
      rec.onstop = () => {
        stopTracks();
        const duration = (performance.now() - started.current) / 1000;
        const mime = rec.mimeType || type || "audio/webm";
        const blob = new Blob(chunks.current, { type: mime });
        if (duration < 1 || blob.size === 0) {
          setPhase("idle");
          onError(VOICE_TEXT.tooShort);
          return;
        }
        setClip({ blob, type: mime, fileName: audioFileName(mime), duration, url: URL.createObjectURL(blob) });
        setPhase("preview");
      };
      recorder.current = rec;
      started.current = performance.now();
      setElapsed(0);
      rec.start(1000);
      setPhase("recording");
      timer.current = window.setInterval(() => {
        const seconds = (performance.now() - started.current) / 1000;
        setElapsed(seconds);
        if (seconds >= maxSeconds && rec.state === "recording") rec.stop();
      }, 250);
    } catch (error) {
      stopTracks();
      setPhase("idle");
      onError(microphoneError(error));
    }
  }

  function stop() {
    if (recorder.current && recorder.current.state === "recording") recorder.current.stop();
  }

  function discard() {
    setClip(null);
    setPhase("idle");
  }

  function send() {
    if (!clip) return;
    onSend({ blob: clip.blob, type: clip.type, fileName: clip.fileName, duration: clip.duration });
    setClip(null);
    setPhase("idle");
  }

  if (phase === "recording") {
    return (
      <div className="flex flex-1 items-center gap-3 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2" role="status">
        <span className="relative flex size-3" aria-hidden>
          <span className="absolute inline-flex size-full rounded-full bg-destructive opacity-75 motion-safe:animate-ping" />
          <span className="relative inline-flex size-3 rounded-full bg-destructive" />
        </span>
        <span className="text-sm font-medium">{t("Recording")}</span>
        <span className="font-mono text-sm tabular-nums">{formatDuration(elapsed)}</span>
        <span className="text-xs text-muted-foreground">/ {formatDuration(maxSeconds)}</span>
        <Button type="button" size="sm" variant="destructive" className="ml-auto" onClick={stop}>
          <Square className="fill-current" />
          {t("Stop")}
        </Button>
      </div>
    );
  }

  if (phase === "preview" && clip) {
    return (
      <div className="flex flex-1 flex-wrap items-center gap-2 rounded-md border bg-secondary/40 px-3 py-2">
        <VoicePlayer src={clip.url} duration={clip.duration} />
        <div className="ml-auto flex gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={discard} disabled={sending}>
            <Trash2 />
            {t("Discard")}
          </Button>
          <Button type="button" size="sm" onClick={send} disabled={sending}>
            {sending ? <Loader2 className="animate-spin" /> : <Send />}
            {t("Send")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Button
      type="button"
      size="icon"
      variant="outline"
      onClick={start}
      disabled={disabled || phase === "asking"}
      aria-label={t("Record a voice message")}
      title={t("Record a voice message")}
    >
      {phase === "asking" ? <Loader2 className="animate-spin" /> : <Mic />}
    </Button>
  );
}
