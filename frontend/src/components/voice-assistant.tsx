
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

import { api } from "../api/api";
import { farmerApi } from "../api/farmer_api";
import type {
  Crop,
  CreateListingRequest,
  FarmerListing,
} from "../types/farmer";

type Stage =
  | "menu"
  | "district"
  | "id"
  | "done"
  | "listing-record"
  | "listing-review"
  | "listing-clarify"
  | "listing-photo"
  | "listing-confirm"
  | "listing-publishing"
  | "listing-success";

type VoiceResultEvent = {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      length: number;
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
  continuous: boolean;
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

type VoiceListingData = {
  intent?: "create_listing" | "other";
  crop_id: number | null;
  crop_name?: string | null;
  quantity: number | null;
  selling_unit: "kg" | "piece" | null;
  asking_price: number | null;
  harvest_date: string | null;
  available_from: string | null;
  expires_at: string | null;
  missing_fields?: string[];
  clarification_question?: string | null;
  summary_bn?: string | null;
};

type VoiceExtractResponse = VoiceListingData;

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

function dateForListing(value: string | null): string | null {
  if (!value) return null;

  const clean = value.trim();

  // The listing API expects an ISO date for harvest_date.
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const parsed = new Date(`${clean}T00:00:00Z`);

    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== clean
    ) {
      return null;
    }

    return clean;
  }

  const parsed = new Date(clean);

  if (Number.isNaN(parsed.getTime())) return null;

  return parsed.toISOString().slice(0, 10);
}

function dateTimeForListing(value: string | null): string | null {
  if (!value) return null;

  const clean = value.trim();

  // Convert a date-only value to Bangladesh midnight.
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const parsed = new Date(`${clean}T00:00:00Z`);

    if (
      Number.isNaN(parsed.getTime()) ||
      parsed.toISOString().slice(0, 10) !== clean
    ) {
      return null;
    }

    return `${clean}T00:00:00+06:00`;
  }

  const parsed = new Date(clean);

  if (Number.isNaN(parsed.getTime())) return null;

  return parsed.toISOString();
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

  // Farmer crop-listing state.
  const [listingTranscript, setListingTranscript] = useState("");
  const [listingData, setListingData] =
    useState<VoiceListingData | null>(null);
  const [cropOptions, setCropOptions] = useState<Crop[]>([]);
  const [listingPhoto, setListingPhoto] = useState<File | null>(null);
  const [listingBusy, setListingBusy] = useState(false);
  const [listingResult, setListingResult] = useState("");

  const [clarifyCrop, setClarifyCrop] = useState("");
  const [clarifyQuantity, setClarifyQuantity] = useState("");
  const [clarifyUnit, setClarifyUnit] = useState<"kg" | "piece">("kg");
  const [clarifyPrice, setClarifyPrice] = useState("");

  const keepListingListeningRef = useRef(false);
  const listingTranscriptRef = useRef("");

  const optionsAreAvailable = Boolean(
    (window as SpeechWindow).SpeechRecognition ??
      (window as SpeechWindow).webkitSpeechRecognition,
  );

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
      keepListingListeningRef.current = false;
      recognitionRef.current?.abort();
      window.speechSynthesis?.removeEventListener(
        "voiceschanged",
        loadVoices,
      );
      window.speechSynthesis?.cancel();
    };
  }, []);

  useEffect(() => {
    keepListingListeningRef.current = false;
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
    keepListingListeningRef.current = false;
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

    setListingTranscript("");
    listingTranscriptRef.current = "";
    setListingData(null);
    setListingPhoto(null);
    setListingResult("");
    setClarifyCrop("");
    setClarifyQuantity("");
    setClarifyUnit("kg");
    setClarifyPrice("");
    setListingBusy(false);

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

    if (role === "farmer") {
      if (choice === 1 || choice === 2) {
        const target = choice === 1 ? "/crop-reco" : "/price-advisor";

        closeAssistant();
        navigate(target);
        return;
      }

      if (choice === 3) {
        void beginCropListing();
        return;
      }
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

    setTranscript((previous) =>
      previous ? `${previous}\n${clean}` : clean,
    );

    if (stage === "menu") {
      setError("");
      return;
    }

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

    recognition.lang = language === "bn" ? "bn-BD" : "en-GB";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.continuous = false;

    recognition.onresult = (event) => {
      for (
        let i = event.resultIndex;
        i < event.results.length;
        i++
      ) {
        const recognizedText = event.results[i]?.[0]?.transcript;

        if (recognizedText) {
          handleTranscript(recognizedText);
        }
      }
    };

    recognition.onerror = (event) => {
      setListening(false);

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

  // ---------------------------------------------------------
  // Farmer voice crop-listing workflow
  // ---------------------------------------------------------

  async function beginCropListing() {
    stopSpeechAndListening();

    setError("");
    setListingTranscript("");
    setListingData(null);
    setListingPhoto(null);
    setListingResult("");
    listingTranscriptRef.current = "";

    try {
      const crops = await farmerApi.listCrops();

      setCropOptions(crops);
      setStage("listing-record");

      const prompt =
        language === "bn"
          ? "আপনার ফসলের নাম, পরিমাণ, একক এবং প্রতি এককের দাম বলুন। সব বলা শেষ হলে Done বলুন।"
          : "Tell me the crop, quantity, unit, and price per unit. Say Done when you have finished.";

      setMessage(prompt);
      speak(prompt);
    } catch {
      setError(
        language === "bn"
          ? "ফসলের তালিকা লোড করা যায়নি। আবার চেষ্টা করুন।"
          : "Could not load the crop catalogue. Please try again.",
      );
      setStage("menu");
    }
  }

  function finishListingRecording() {
    if (!keepListingListeningRef.current && !listening) {
      // Also allow the on-screen Done button to finish a recording
      // after the browser has temporarily stopped listening.
    }

    keepListingListeningRef.current = false;
    recognitionRef.current?.stop();
    setListening(false);

    const finalText = listingTranscriptRef.current.trim();

    if (!finalText) {
      setError(
        language === "bn"
          ? "আপনার কথা শনাক্ত করা যায়নি। আবার চেষ্টা করুন।"
          : "No speech was recognized. Please try again.",
      );
      return;
    }

    setListingTranscript(finalText);
    setStage("listing-review");

    const prompt =
      language === "bn"
        ? "আপনার কথাগুলো লেখা হয়েছে। প্রয়োজনে সম্পাদনা করে নিশ্চিত করুন।"
        : "Your speech has been transcribed. Review and edit it before confirming.";

    setMessage(prompt);
    speak(prompt);
  }

  function startListingRecording() {
    if (listening) {
      finishListingRecording();
      return;
    }

    const speechWindow = window as SpeechWindow;

    const Recognition =
      speechWindow.SpeechRecognition ??
      speechWindow.webkitSpeechRecognition;

    if (!Recognition) {
      setError(
        language === "bn"
          ? "এই ব্রাউজারে কণ্ঠস্বর শনাক্ত করা যায় না।"
          : "Speech recognition is unavailable in this browser.",
      );
      return;
    }

    window.speechSynthesis?.cancel();

    listingTranscriptRef.current = "";
    setListingTranscript("");
    setError("");
    keepListingListeningRef.current = true;

    function startSession() {
      if (!keepListingListeningRef.current) return;

      const recognition = new Recognition();
      recognitionRef.current = recognition;

      recognition.lang = language === "bn" ? "bn-BD" : "en-GB";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.continuous = true;

      recognition.onresult = (event) => {
        for (
          let i = event.resultIndex;
          i < event.results.length;
          i++
        ) {
          const result = event.results[i];

          if (!result?.isFinal) continue;

          const recognized = result[0]?.transcript?.trim();

          if (!recognized) continue;

          // Detect English and Bangla finish phrases.
          const donePattern =
            /(?:^|\s)(done|finished|that's all|শেষ|হয়ে গেছে)\s*[.!?।,]*$/i;

          const doneMatch = donePattern.test(recognized);

          if (doneMatch) {
            const withoutDone = recognized
              .replace(donePattern, "")
              .trim();

            if (withoutDone) {
              listingTranscriptRef.current +=
                (listingTranscriptRef.current ? " " : "") +
                withoutDone;
            }

            finishListingRecording();
            return;
          }

          listingTranscriptRef.current +=
            (listingTranscriptRef.current ? " " : "") +
            recognized;

          setListingTranscript(listingTranscriptRef.
