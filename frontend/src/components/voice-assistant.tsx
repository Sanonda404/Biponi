
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Mic, RotateCcw, Send, Square, Volume2, X } from "lucide-react";
import { useLanguage } from "./language-context";
import { Button } from "./ui/button";
import { field } from "./market-ui";
import {
  assistantGreeting,
  chooseClearVoice,
  clearSpeechSettings,
} from "../lib/assistant-speech";
import {
  getVoiceService,
  parseVoiceChoice,
  voiceMenus,
  type VoiceService,
} from "../lib/voice-menu";
import type { Role } from "../lib/market";
import farmerChatIcon from "../assets/farmer-chat-icon.png.asset.json";

type Stage = "menu" | "district" | "id" | "done";

type VoiceResultEvent = {
  results: { [index: number]: { [index: number]: { transcript: string } } };
};

type VoiceRecognition = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: VoiceResultEvent) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type VoiceRecognitionConstructor = new () => VoiceRecognition;

type SpeechWindow = Window &
  typeof globalThis & {
    SpeechRecognition?: VoiceRecognitionConstructor;
    webkitSpeechRecognition?: VoiceRecognitionConstructor;
  };

const roleNames: Record<Role, string> = {
  farmer: "কৃষক",
  buyer: "ক্রেতা",
  driver: "ড্রাইভার",
};

const bengaliNumbers = ["", "১", "২", "৩", "৪", "৫"];
const initialPrompt = "যে সেবাটি চান, সেই নম্বরটি বলুন বা নিচে চাপুন।";

function FarmerAvatar({ large = false }: { large?: boolean }) {
  return (
    <img
      src={farmerChatIcon.url}
      alt=""
      className={`${large ? "size-full" : "size-12"} shrink-0 rounded-full object-contain`}
      aria-hidden="true"
    />
  );
}

export function VoiceAssistant({ role }: { role: Role }) {
  const { t, language } = useLanguage();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<Stage>("menu");
  const [selected, setSelected] = useState<VoiceService | null>(null);
  const [district, setDistrict] = useState("");
  const [accountId, setAccountId] = useState("");
  const [answer, setAnswer] = useState("");
  const [transcript, setTranscript] = useState("");
  const [message, setMessage] = useState(initialPrompt);
  const [error, setError] = useState("");
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(true);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceName, setVoiceName] = useState("");

  const recognitionRef = useRef<VoiceRecognition | null>(null);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  const options = voiceMenus[role];
  const greeting = assistantGreeting[language];
  const spokenMenu = options
    .map((option) =>
      language === "bn"
        ? option.spoken
        : `${option.id}. ${t(option.label)}`,
    )
    .join("। ");

  useEffect(() => {
    const speechWindow = window as SpeechWindow;
    setVoiceSupported(
      Boolean(
        speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition,
      ),
    );

    const loadVoices = () => {
      setVoices(window.speechSynthesis?.getVoices() ?? []);
    };

    loadVoices();
    window.speechSynthesis?.addEventListener("voiceschanged", loadVoices);

    return () => {
      window.speechSynthesis?.removeEventListener("voiceschanged", loadVoices);
      recognitionRef.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  useEffect(() => {
    window.speechSynthesis?.cancel();
    recognitionRef.current?.abort();
    setListening(false);
    setVoiceName("");
  }, [language]);

  function stopSpeechAndListening() {
    recognitionRef.current?.stop();
    setListening(false);
    window.speechSynthesis?.cancel();
  }

  function speak(text: string) {
    if (!("speechSynthesis" in window)) return;

    window.speechSynthesis.cancel();
    const available = window.speechSynthesis.getVoices();
    const selectedVoice =
      available.find((v) => v.name === voiceName && v.lang.startsWith(language)) ??
      chooseClearVoice(available, language);

    if (language === "bn" && available.length > 0 && !selectedVoice) {
      setError(
        "এই ডিভাইসে বাংলা ভয়েস ইনস্টল করা নেই। আপনি বাটন চাপতে বা লিখে উত্তর দিতে পারেন।",
      );
      return;
    }

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = language === "bn" ? "bn-BD" : "en-GB";
    Object.assign(utterance, clearSpeechSettings);
    if (selectedVoice) utterance.voice = selectedVoice;

    utteranceRef.current = utterance;
    utterance.onend = () => {
      utteranceRef.current = null;
    };

    window.speechSynthesis.speak(utterance);
  }

  function openAssistant() {
    setOpen(true);
    speak(`${greeting} ${spokenMenu}।`);
  }

  function closeAssistant() {
    stopSpeechAndListening();
    setOpen(false);
  }

  function reset(speakMenu = true) {
    stopSpeechAndListening();
    setStage("menu");
    setSelected(null);
    setDistrict("");
    setAccountId("");
    setAnswer("");
    setTranscript("");
    setError("");
    setMessage(initialPrompt);
    if (speakMenu) {
      speak(`${initialPrompt} ${spokenMenu}।`);
    }
  }

  function choose(choice: number) {
    const service = getVoiceService(role, choice);

    if (!service) {
      const reply =
        role === "farmer"
          ? "দুঃখিত, নম্বরটি বুঝতে পারিনি। এক অথবা দুই বলুন।"
          : "দুঃখিত, নম্বরটি বুঝতে পারিনি। এক, দুই, তিন, চার বা পাঁচ বলুন।";

      setError(reply);
      setMessage(reply);
      speak(reply);
      return;
    }

    stopSpeechAndListening();
    setSelected(service);
    setAnswer("");
    setError("");

    // Farmer option 1: Crop recommendations
    // Farmer option 2: Price forecast
    if (role === "farmer" && (choice === 1 || choice === 2)) {
      const target = choice === 1 ? "/crop-reco" : "/price-advisor";

      closeAssistant();
      navigate(target);
      return;
    }

    if (service.needsDistrict) {
      const prompt = `${service.label} বেছে নিয়েছেন। আপনার জেলা বলুন।`;
      setStage("district");
      setMessage(prompt);
      speak(prompt);
      return;
    }

    const reply = `আপনি ${service.label} বেছে নিয়েছেন। এটি এখন একটি ডেমো। এই সেবার বিস্তারিত উত্তর পরে যুক্ত হবে।`;
    setStage("done");
    setMessage(reply);
    speak(reply);
  }

  function submitAnswer(value: string) {
    const clean = value.trim();
    if (!clean || !selected) return;

    stopSpeechAndListening();
    setAnswer("");
    setError("");

    if (stage === "district") {
      setDistrict(clean);
      if (selected.needsId) {
        const prompt = "ধন্যবাদ। এখন আপনার আইডি বলুন।";
        setStage("id");
        setMessage(prompt);
        speak(prompt);
      } else {
        const reply = `ধন্যবাদ। আপনার জেলা ${clean} নোট করা হয়েছে। ${selected.label} সেবাটি পরবর্তী ধাপে চালু হবে।`;
        setStage("done");
        setMessage(reply);
        speak(reply);
      }
      return;
    }

    if (stage === "id") {
      const reply = `ধন্যবাদ। জেলা ${district}, আইডি ${clean} নোট করা হয়েছে। ড্রাইভারের অবস্থান দেখার সেবাটি পরবর্তী ধাপে চালু হবে।`;
      setAccountId(clean);
      setStage("done");
      setMessage(reply);
      speak(reply);
    }
  }

  function handleTranscript(text: string) {
    setTranscript(text);

    if (stage === "menu") {
      const choice = parseVoiceChoice(text);

      if (choice === null) {
        const reply =
          role === "farmer"
            ? "দুঃখিত, নম্বরটি বুঝতে পারিনি। এক অথবা দুই বলুন।"
            : "দুঃখিত, নম্বরটি বুঝতে পারিনি। এক থেকে পাঁচ-এর মধ্যে একটি নম্বর বলুন.";

        setError(reply);
        setMessage(reply);
        speak(reply);
      } else {
        choose(choice);
      }
      return;
    }

    if (stage === "district" || stage === "id") {
      submitAnswer(text);
    }
  }

  function startListening() {
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const speechWindow = window as SpeechWindow;
    const Recognition =
      speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;

    if (!Recognition) {
      setError(
        "এই ব্রাউজারে কণ্ঠস্বর শনাক্ত করা যায় না। নিচের নম্বর বা লেখার ঘর ব্যবহার করুন।",
      );
      return;
    }

    window.speechSynthesis?.cancel();

    const recognition = new Recognition();
    recognitionRef.current = recognition;
    recognition.lang = language === "bn" ? "bn-BD" : "en-GB";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const text = event.results[0]?.[0]?.transcript;
      if (text) handleTranscript(text);
    };

    recognition.onerror = () => {
      setListening(false);
      setError(
        "আপনার কথা শুনতে সমস্যা হয়েছে। আবার চেষ্টা করুন বা নিচের নম্বর ব্যবহার করুন।",
      );
    };

    recognition.onend = () => {
      setListening(false);
    };

    setError("");
    setTranscript("");

    try {
      recognition.start();
      setListening(true);
    } catch {
      setError("মাইক্রোফোন চালু করা যায়নি। অনুমতি দিয়ে আবার চেষ্টা করুন।");
    }
  }

  function handleAnswerSubmit(event: FormEvent) {
    event.preventDefault();
    submitAnswer(answer);
  }

  if (!open) {
    return (
      <Button
        variant="outline"
        className="assistant-launcher fixed bottom-4 right-4 z-40 h-auto gap-2 rounded-full bg-card py-1 pl-1 pr-3 shadow-md"
        onClick={openAssistant}
        aria-label={t("সহচরী বার্তালাপ খুলুন")}
        title={t("সহচরী বার্তালাপ")}
      >
        <span className="block size-10 overflow-hidden rounded-full">
          <FarmerAvatar large />
        </span>
        <span className="font-bengali text-sm font-semibold text-primary">
          সহচরী
        </span>
      </Button>
    );
  }

  return (
    <section
      className="assistant-panel fixed inset-x-3 bottom-3 z-50 mx-auto flex max-h-[90vh] max-w-md flex-col overflow-hidden rounded-xl border bg-card shadow-2xl sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-96"
      aria-label={t("সহচরী বার্তালাপ")}
    >
      <header className="flex items-center gap-3 border-b bg-secondary/50 p-4">
        <FarmerAvatar />
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-xl font-semibold">
            {t("সহচরী বার্তালাপ")}
          </h2>
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <Volume2 className="size-3.5" />
            {t("বাংলায় বলুন · ")}
            {roleNames[role]}
            {t(" সেবা")}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("সহচরী বার্তালাপ বন্ধ করুন")}
          onClick={closeAssistant}
        >
          <X />
        </Button>
      </header>

      <div className="space-y-4 overflow-y-auto p-4">
        <div
          className="rounded-lg bg-muted p-3 text-sm leading-relaxed"
          aria-live="polite"
        >
          {t(message)}
        </div>

        {stage === "menu" && (
          <div className="space-y-2">
            {options.map((option) => (
              <button
                key={option.id}
                type="button"
                onClick={() => choose(option.id)}
                className="flex w-full items-center gap-3 rounded-lg border bg-background p-3 text-left text-sm transition-colors hover:bg-accent focus:outline-none focus:ring-2 focus:ring-ring"
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary font-semibold text-primary-foreground">
                  {bengaliNumbers[option.id]}
                </span>
                <span className="flex-1">{t(option.label)}</span>
                <Mic className="size-4 shrink-0 text-muted-foreground" />
              </button>
            ))}
          </div>
        )}

        {(stage === "district" || stage === "id") && (
          <form onSubmit={handleAnswerSubmit} className="space-y-2">
            <label className="block text-xs font-medium">
              {t(stage === "district" ? "আপনার জেলা" : "আপনার আইডি")}
            </label>
            <div className="flex gap-2">
              <input
                autoFocus
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                aria-label={t(
                  stage === "district" ? "আপনার জেলা" : "আপনার আইডি",
                )}
                placeholder={t(
                  stage === "district" ? "যেমন: বগুড়া" : "যেমন: F001",
                )}
                className={field}
              />
              <Button type="submit" size="icon" aria-label={t("উত্তর পাঠান")}>
                <Send />
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("বলতে মাইক্রোফোনে চাপুন, অথবা লিখে পাঠান।")}
            </p>
          </form>
        )}

        {stage === "done" && (
          <Button
            variant="outline"
            className="w-full"
            onClick={() => reset(true)}
          >
            <RotateCcw />
            {t("আবার সেবা বেছে নিন")}
          </Button>
        )}

        {transcript && (
          <p className="rounded bg-secondary/50 p-2 text-xs text-secondary-foreground">
            <b>{t("আপনি বলেছেন:")}</b> {transcript}
          </p>
        )}

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {t(error)}
          </p>
        )}

        {accountId && stage === "done" && (
          <p className="text-xs text-muted-foreground">
            {t("জেলা: ")}
            {district}
            {t(" · আইডি: ")}
            {accountId}
          </p>
        )}
      </div>

      <footer className="space-y-2 border-t p-4">
        <label className="block text-xs text-muted-foreground">
          {t("Voice")}
          <select
            aria-label={t("Voice")}
            value={voiceName}
            onChange={(e) => setVoiceName(e.target.value)}
            className="map-select mt-1"
          >
            <option value="">{t("Best available voice")}</option>
            {voices
              .filter((v) => v.lang.startsWith(language))
              .map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name}
                </option>
              ))}
          </select>
        </label>

        <Button
          variant={listening ? "destructive" : "default"}
          className="w-full"
          onClick={startListening}
          disabled={!voiceSupported || stage === "done"}
        >
          {listening ? <Square /> : <Mic />}
          {t(
            listening
              ? "শুনছি… থামাতে চাপুন"
              : voiceSupported
                ? "বলতে মাইক্রোফোনে চাপুন"
                : "কণ্ঠস্বর এই ব্রাউজারে নেই",
          )}
        </Button>

        <p className="mt-2 text-center text-[11px] text-muted-foreground">
          {t("ডেমো সহচরী · নম্বর বলুন বা চাপুন · কোনো তথ্য সংরক্ষণ হয় না")}
        </p>
      </footer>
    </section>
  );
}
