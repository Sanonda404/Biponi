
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
  voiceMenus,
  type VoiceService,
} from "../lib/voice-menu";
import type { Role } from "../lib/market";
import farmerChatIcon from "../assets/farmer-chat-icon.png.asset.json";

type Stage = "menu" | "district" | "id" | "done";

type VoiceResultEvent = {
  results: {
    [index: number]: {
      [index: number]: {
        transcript: string;
      };
    };
  };
};

type VoiceRecognitionErrorEvent = {
  error: string;
};

type VoiceRecognition = {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: VoiceResultEvent) => void) | null;
  onerror: ((event: VoiceRecognitionErrorEvent) => void) | null;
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

  const initialPrompt =
    language === "bn"
      ? "আপনার পছন্দের সেবাটি নিচের বাটনে চাপ দিয়ে বেছে নিন। কথা বলতে মাইক্রোফোনে চাপুন।"
      : "Choose a service using one of the buttons below. You can also speak using the microphone.";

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
    .map((option) => t(option.label))
    .join(language === "bn" ? "। " : ". ");

  useEffect(() => {
    const speechWindow = window as SpeechWindow;

    setVoiceSupported(
      Boolean(
        speechWindow.SpeechRecognition ??
          speechWindow.webkitSpeechRecognition,
      ),
    );

    const loadVoices = () => {
      setVoices(window.speechSynthesis?.getVoices() ?? []);
    };

    loadVoices();
    window.speechSynthesis?.addEventListener("voiceschanged", loadVoices);

    return () => {
      window.speechSynthesis?.removeEventListener(
        "voiceschanged",
        loadVoices,
      );
      recognitionRef.current?.abort();
      window.speechSynthesis?.cancel();
    };
  }, []);

  useEffect(() => {
    window.speechSynthesis?.cancel();
    recognitionRef.current?.abort();

    setListening(false);
    setVoiceName("");
    setError("");
    setMessage(
      language === "bn"
        ? "আপনার পছন্দের সেবাটি নিচের বাটনে চাপ দিয়ে বেছে নিন। কথা বলতে মাইক্রোফোনে চাপুন।"
        : "Choose a service using one of the buttons below. You can also speak using the microphone.",
    );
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
      available.find(
        (voice) =>
          voice.name === voiceName &&
          voice.lang.toLowerCase().startsWith(language),
      ) ?? chooseClearVoice(available, language);

    if (language === "bn" && available.length > 0 && !selectedVoice) {
      setError(
        "এই ডিভাইসে বাংলা ভয়েস ইনস্টল করা নেই। আপনি বাটন চাপতে বা লিখে উত্তর দিতে পারেন।",
      );
      return;
    }

    const utterance = new SpeechSynthesisUtterance(text);

    utterance.lang = language === "bn" ? "bn-BD" : "en-GB";

    Object.assign(utterance, clearSpeechSettings);

    if (selectedVoice) {
      utterance.voice = selectedVoice;
    }

    utteranceRef.current = utterance;

    utterance.onend = () => {
      utteranceRef.current = null;
    };

    window.speechSynthesis.speak(utterance);
  }

  function openAssistant() {
    setOpen(true);
    speak(`${greeting} ${spokenMenu}`);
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
      speak(`${initialPrompt} ${spokenMenu}`);
    }
  }

  function choose(choice: number) {
    const service = getVoiceService(role, choice);

    if (!service) {
      const reply =
        language === "bn"
          ? "দুঃখিত, এই সেবাটি পাওয়া যায়নি। আবার চেষ্টা করুন।"
          : "Sorry, this service is unavailable. Please try again.";

      setError(reply);
      setMessage(reply);
      speak(reply);
      return;
    }

    stopSpeechAndListening();

    setSelected(service);
    setAnswer("");
    setError("");

    const serviceLabel = t(service.label);

    if (role === "farmer" && (choice === 1 || choice === 2)) {
      const target = choice === 1 ? "/crop-reco" : "/price-advisor";

      closeAssistant();
      navigate(target);
      return;
    }

    if (service.needsDistrict) {
      const prompt =
        language === "bn"
          ? `${serviceLabel} বেছে নিয়েছেন। আপনার জেলা বলুন।`
          : `You selected ${serviceLabel}. Please tell me your district.`;

      setStage("district");
      setMessage(prompt);
      speak(prompt);
      return;
    }

    const reply =
      language === "bn"
        ? `আপনি ${serviceLabel} বেছে নিয়েছেন। এটি এখন একটি ডেমো। এই সেবার বিস্তারিত উত্তর পরে যুক্ত হবে।`
        : `You selected ${serviceLabel}. This is currently a demo. More details about this service will be available soon.`;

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
        const prompt =
          language === "bn"
            ? "ধন্যবাদ। এখন আপনার আইডি বলুন।"
            : "Thank you. Now please tell me your ID.";

        setStage("id");
        setMessage(prompt);
        speak(prompt);
      } else {
        const reply =
          language === "bn"
            ? `ধন্যবাদ। আপনার জেলা ${clean} নোট করা হয়েছে। ${t(selected.label)} সেবাটি পরবর্তী ধাপে চালু হবে।`
            : `Thank you. Your district, ${clean}, has been noted. The ${t(selected.label)} service will be available in a future update.`;

        setStage("done");
        setMessage(reply);
        speak(reply);
      }

      return;
    }

    if (stage === "id") {
      const reply =
        language === "bn"
          ? `ধন্যবাদ। জেলা ${district}, আইডি ${clean} নোট করা হয়েছে। ড্রাইভারের অবস্থান দেখার সেবাটি পরবর্তী ধাপে চালু হবে।`
          : `Thank you. District: ${district}. ID: ${clean}. The driver location service will be available in a future update.`;

      setAccountId(clean);
      setStage("done");
      setMessage(reply);
      speak(reply);
    }
  }

  function handleTranscript(recognizedText: string) {
    const clean = recognizedText.trim();

    if (!clean) return;

    // Preserve every successful recognition result.
    setTranscript((previous) =>
      previous ? `${previous}\n${clean}` : clean,
    );

    // Speech in the menu is transcription only.
    // Menu choices are made exclusively by clicking buttons.
    if (stage === "menu") {
      setError("");
      return;
    }

    // Voice input continues to work for district and ID.
    if (stage === "district" || stage === "id") {
      submitAnswer(clean);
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
      speechWindow.SpeechRecognition ??
      speechWindow.webkitSpeechRecognition;

    if (!Recognition) {
      const unsupportedMessage =
        language === "bn"
          ? "এই ব্রাউজারে কণ্ঠস্বর শনাক্ত করা যায় না। অনুগ্রহ করে লিখে উত্তর দিন।"
          : "Speech recognition is not available in this browser. Please type your answer instead.";

      setError(unsupportedMessage);
      return;
    }

    window.speechSynthesis?.cancel();

    const recognition = new Recognition();

    recognitionRef.current = recognition;

    // Keep the existing language configuration.
    recognition.lang = language === "bn" ? "bn-BD" : "en-GB";

    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const recognizedText = event.results[0]?.[0]?.transcript;

      if (recognizedText) {
        handleTranscript(recognizedText);
      }
    };

    recognition.onerror = (event) => {
      setListening(false);

      // A deliberate stop/cancellation is not a user-facing error.
      if (event.error === "aborted") return;

      const errorMessages: Record<
        string,
        { en: string; bn: string }
      > = {
        "no-speech": {
          en: "I couldn't hear anything. Please speak again.",
          bn: "আপনার কথা শুনতে পাইনি। আবার বলুন।",
        },
        "not-allowed": {
          en: "Microphone permission was denied. Please allow microphone access.",
          bn: "মাইক্রোফোন ব্যবহারের অনুমতি দিন।",
        },
        "audio-capture": {
          en: "No microphone was detected. Please check your microphone.",
          bn: "মাইক্রোফোন খুঁজে পাওয়া যায়নি। মাইক্রোফোন পরীক্ষা করুন।",
        },
        network: {
          en: "Speech recognition could not connect to its service. Check your internet connection and try again.",
          bn: "কণ্ঠস্বর শনাক্তকরণ সেবার সঙ্গে সংযোগ করা যায়নি। ইন্টারনেট পরীক্ষা করে আবার চেষ্টা করুন।",
        },
        "service-not-allowed": {
          en: "Speech recognition is unavailable right now. Please try again later.",
          bn: "কণ্ঠস্বর শনাক্তকরণ এখন উপলব্ধ নয়। পরে চেষ্টা করুন।",
        },
        "language-not-supported": {
          en: "This speech recognition language is not supported by your browser.",
          bn: "আপনার ব্রাউজারে এই ভাষার কণ্ঠস্বর শনাক্তকরণ সমর্থিত নয়।",
        },
      };

      const selectedError =
        errorMessages[event.error] ?? {
          en: `Speech recognition failed (${event.error}). Please try again.`,
          bn: `কণ্ঠস্বর শনাক্ত করতে সমস্যা হয়েছে (${event.error})। আবার চেষ্টা করুন।`,
        };

      setError(
        language === "bn" ? selectedError.bn : selectedError.en,
      );
    };

    recognition.onend = () => {
      setListening(false);
    };

    setError("");

    try {
      recognition.start();
      setListening(true);
    } catch {
      setListening(false);

      setError(
        language === "bn"
          ? "মাইক্রোফোন চালু করা যায়নি। অনুমতি দিয়ে আবার চেষ্টা করুন।"
          : "Could not start the microphone. Check its permission and try again.",
      );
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
            {language === "bn" ? "বাংলায় বলুন · " : "Speak in English · "}
            {roleNames[role]}
            {language === "bn" ? " সেবা" : " service"}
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

                <span className="flex-1">
                  {t(option.label)}
                </span>

                <Mic className="size-4 shrink-0 text-muted-foreground" />
              </button>
            ))}
          </div>
        )}

        {(stage === "district" || stage === "id") && (
          <form onSubmit={handleAnswerSubmit} className="space-y-2">
            <label className="block text-xs font-medium">
              {language === "bn"
                ? stage === "district"
                  ? "আপনার জেলা"
                  : "আপনার আইডি"
                : stage === "district"
                  ? "Your district"
                  : "Your ID"}
            </label>

            <div className="flex gap-2">
              <input
                autoFocus
                value={answer}
                onChange={(event) => setAnswer(event.target.value)}
                aria-label={
                  stage === "district" ? "Your district" : "Your ID"
                }
                placeholder={
                  language === "bn"
                    ? stage === "district"
                      ? "যেমন: বগুড়া"
                      : "যেমন: F001"
                    : stage === "district"
                      ? "Example: Bogura"
                      : "Example: F001"
                }
                className={field}
              />

              <Button
                type="submit"
                size="icon"
                aria-label={t("উত্তর পাঠান")}
              >
                <Send />
              </Button>
            </div>

            <p className="text-xs text-muted-foreground">
              {language === "bn"
                ? "বলতে মাইক্রোফোনে চাপুন, অথবা লিখে পাঠান।"
                : "Press the microphone to speak, or type your answer."}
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
          <div className="whitespace-pre-line rounded bg-secondary/50 p-3 text-xs leading-relaxed text-secondary-foreground">
            <b>
              {language === "bn" ? "আপনি বলেছেন:" : "You said:"}
            </b>
            {"\n"}
            {transcript}
          </div>
        )}

        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}

        {accountId && stage === "done" && (
          <p className="text-xs text-muted-foreground">
            {language === "bn" ? "জেলা: " : "District: "}
            {district}
            {language === "bn" ? " · আইডি: " : " · ID: "}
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
            onChange={(event) => setVoiceName(event.target.value)}
            className="map-select mt-1"
          >
            <option value="">
              {t("Best available voice")}
            </option>

            {voices
              .filter((voice) =>
                voice.lang.toLowerCase().startsWith(language),
              )
              .map((voice) => (
                <option key={voice.name} value={voice.name}>
                  {voice.name}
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

          {language === "bn"
            ? listening
              ? "শুনছি… থামাতে চাপুন"
              : voiceSupported
                ? "বলতে মাইক্রোফোনে চাপুন"
                : "কণ্ঠস্বর এই ব্রাউজারে নেই"
            : listening
              ? "Listening… Press to stop"
              : voiceSupported
                ? "Press microphone to speak"
                : "Speech recognition unavailable"}
        </Button>

        <p className="mt-2 text-center text-[11px] text-muted-foreground">
          {language === "bn"
            ? "ডেমো সহচরী · সেবা বাটনে চাপুন · কথা বলতে মাইক্রোফোনে চাপুন"
            : "Biponi Assistant · Select a service · Press the microphone to speak"}
        </p>
      </footer>
    </section>
  );
  }
