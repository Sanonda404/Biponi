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
  crop_id: number | null;
  quantity: number | null;
  selling_unit: "kg" | "piece" | null;
  asking_price: number | null;
  harvest_date: string | null;
  available_from: string | null;
  expires_at: string | null;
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

          const donePattern =
            /(?:^|\s)(done|finished|that's all|শেষ|হয়ে গেছে)\s*[.!?।,]*$/i;

          if (donePattern.test(recognized)) {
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

          setListingTranscript(listingTranscriptRef.current);
        }
      };

      recognition.onerror = (event) => {
        if (event.error === "aborted") return;

        if (event.error !== "no-speech") {
          keepListingListeningRef.current = false;
          setListening(false);

          setError(
            language === "bn"
              ? "শুনতে সমস্যা হয়েছে। আবার মাইক্রোফোন চাপুন।"
              : "There was a speech recognition problem. Please try again.",
          );
        }
      };

      recognition.onend = () => {
        if (keepListingListeningRef.current) {
          startSession();
        } else {
          setListening(false);
        }
      };

      try {
        recognition.start();
        setListening(true);
      } catch {
        keepListingListeningRef.current = false;
        setListening(false);

        setError(
          language === "bn"
            ? "মাইক্রোফোন চালু করা যায়নি। আবার চেষ্টা করুন।"
            : "Could not start the microphone. Please try again.",
        );
      }
    }

    startSession();
  }

  async function extractListingDetails() {
    const cleanTranscript = listingTranscript.trim();

    if (cleanTranscript.length < 3) {
      setError(
        language === "bn"
          ? "আরও কিছু তথ্য বলুন।"
          : "Please provide a little more information.",
      );
      return;
    }

    setListingBusy(true);
    setError("");

    try {
      const response = await api.post<VoiceExtractResponse>(
        "/api/farmer/listings/voice-extract",
        { transcript: cleanTranscript },
      );

      const data = response.data;

      setListingData(data);

      setClarifyCrop(data.crop_id ? String(data.crop_id) : "");
      setClarifyQuantity(
        data.quantity !== null ? String(data.quantity) : "",
      );
      setClarifyUnit(data.selling_unit ?? "kg");
      setClarifyPrice(
        data.asking_price !== null ? String(data.asking_price) : "",
      );

      const missingRequired =
        !data.crop_id ||
        data.quantity === null ||
        !data.selling_unit ||
        data.asking_price === null;

      if (missingRequired) {
        setStage("listing-clarify");
        setMessage(
          language === "bn"
            ? "কিছু প্রয়োজনীয় তথ্য পাওয়া যায়নি। শুধু সেগুলো পূরণ করুন।"
            : "Some required details are missing. Please provide only those.",
        );
      } else {
        setStage("listing-photo");
        setMessage(
          language === "bn"
            ? "তথ্য বুঝতে পেরেছি। চাইলে একটি ছবি যোগ করতে পারেন।"
            : "I understood the details. You can optionally add a photo.",
        );
      }
    } catch {
      setError(
        language === "bn"
          ? "তথ্য বুঝতে সমস্যা হয়েছে। আবার চেষ্টা করুন।"
          : "Could not understand the listing. Please try again.",
      );
    } finally {
      setListingBusy(false);
    }
  }

  function saveListingClarifications() {
    if (!listingData) return;

    const cropId = Number(clarifyCrop);
    const quantity = Number(clarifyQuantity);
    const price = Number(clarifyPrice);

    if (
      !cropOptions.some((crop) => crop.crop_id === cropId) ||
      !Number.isFinite(quantity) ||
      quantity <= 0 ||
      !Number.isFinite(price) ||
      price <= 0 ||
      !clarifyUnit
    ) {
      setError(
        language === "bn"
          ? "ফসল, পরিমাণ, একক এবং দাম সঠিকভাবে পূরণ করুন।"
          : "Please enter a valid crop, quantity, unit, and price.",
      );
      return;
    }

    setListingData({
      ...listingData,
      crop_id: cropId,
      quantity,
      selling_unit: clarifyUnit,
      asking_price: price,
    });

    setError("");
    setStage("listing-photo");

    const prompt =
      language === "bn"
        ? "ধন্যবাদ। চাইলে এখন ফসলের একটি ছবি যোগ করতে পারেন, অথবা Skip করতে পারেন।"
        : "Thank you. You can now add a crop photo or skip this step.";

    setMessage(prompt);
    speak(prompt);
  }

  function continueWithoutPhoto() {
    setListingPhoto(null);
    setError("");
    setStage("listing-confirm");

    const prompt =
      language === "bn"
        ? "আপনার বিজ্ঞাপনের তথ্যগুলো দেখে প্রকাশ করার জন্য নিশ্চিত করুন।"
        : "Review your listing details and confirm when you are ready to publish.";

    setMessage(prompt);
    speak(prompt);
  }

  async function publishVoiceListing() {
    if (!listingData || listingData.crop_id === null) return;

    if (
      listingData.quantity === null ||
      listingData.selling_unit === null ||
      listingData.asking_price === null
    ) {
      setError(
        language === "bn"
          ? "বিজ্ঞাপন তৈরির জন্য প্রয়োজনীয় তথ্য অনুপস্থিত।"
          : "Required listing information is missing.",
      );
      return;
    }

    setListingBusy(true);
    setStage("listing-publishing");
    setError("");
    setListingResult("");

    try {
      const payload: CreateListingRequest = {
        crop_id: listingData.crop_id,
        selling_unit: listingData.selling_unit,
        quantity_kg: listingData.quantity,
        available_qty_kg: listingData.quantity,
        asking_price_per_kg: listingData.asking_price,
        harvest_date: dateForListing(listingData.harvest_date),
        available_from: dateTimeForListing(listingData.available_from),
        expires_at: dateTimeForListing(listingData.expires_at),
      };

      const created: FarmerListing =
        await farmerApi.createListing(payload);

      let resultMessage =
        language === "bn"
          ? "আপনার ফসলের বিজ্ঞাপন সফলভাবে তৈরি হয়েছে।"
          : "Your crop listing was created successfully.";

      if (listingPhoto) {
        try {
          await farmerApi.uploadListingPhoto(
            created.listing_id,
            listingPhoto,
          );

          resultMessage +=
            language === "bn"
              ? " ছবিটিও সফলভাবে যোগ হয়েছে।"
              : " Your photo was uploaded successfully.";
        } catch {
          resultMessage +=
            language === "bn"
              ? " তবে বিজ্ঞাপন তৈরি হলেও ছবিটি আপলোড করা যায়নি। পরে বিজ্ঞাপন থেকে ছবি যোগ করতে পারবেন।"
              : " The listing was created, but the photo could not be uploaded. You can add it later from your listing.";
        }
      }

      setListingResult(resultMessage);
      setStage("listing-success");
      setMessage(resultMessage);
      speak(resultMessage);
    } catch {
      setStage("listing-confirm");
      setError(
        language === "bn"
          ? "বিজ্ঞাপন প্রকাশ করা যায়নি। তথ্য ও ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।"
          : "The listing could not be published. Check your information and connection, then try again.",
      );
    } finally {
      setListingBusy(false);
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

                <span className="flex-1">{t(option.label)}</span>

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
            <b>{language === "bn" ? "আপনি বলেছেন:" : "You said:"}</b>
            {"\n"}
            {transcript}
          </div>
        )}

        {stage === "listing-record" && (
          <div className="space-y-3">
            <p className="text-sm">
              {language === "bn"
                ? "ফসলের নাম, পরিমাণ, একক এবং দাম বলুন। সব বলা শেষ হলে Done বলুন।"
                : "Tell me the crop, quantity, unit, and price. Say Done when finished."}
            </p>

            {listingTranscript && (
              <div className="whitespace-pre-wrap rounded-lg bg-secondary/50 p-3 text-sm">
                {listingTranscript}
              </div>
            )}

            <Button
              className="w-full"
              variant="outline"
              onClick={finishListingRecording}
              disabled={!listingTranscript.trim()}
            >
              {language === "bn"
                ? "Done — লেখা পর্যালোচনা করুন"
                : "Done — Review transcript"}
            </Button>
          </div>
        )}

        {stage === "listing-review" && (
          <div className="space-y-3">
            <label className="text-sm font-medium">
              {language === "bn"
                ? "আপনার বলা কথাগুলো সম্পাদনা করুন"
                : "Review and edit your transcript"}
            </label>

            <textarea
              className={`${field} min-h-32 w-full`}
              value={listingTranscript}
              onChange={(event) => setListingTranscript(event.target.value)}
            />

            <Button
              className="w-full"
              onClick={extractListingDetails}
              disabled={listingBusy || !listingTranscript.trim()}
            >
              {listingBusy
                ? language === "bn"
                  ? "তথ্য বিশ্লেষণ হচ্ছে..."
                  : "Analysing details..."
                : language === "bn"
                  ? "নিশ্চিত করুন"
                  : "Confirm transcript"}
            </Button>

            <Button
              className="w-full"
              variant="outline"
              onClick={() => {
                listingTranscriptRef.current = "";
                setListingTranscript("");
                setStage("listing-record");
                setError("");
              }}
            >
              {language === "bn" ? "আবার কথা বলুন" : "Record again"}
            </Button>
          </div>
        )}

        {stage === "listing-clarify" && listingData && (
          <div className="space-y-3">
            <p className="text-sm font-medium">
              {language === "bn"
                ? "শুধু যে তথ্যগুলো পাওয়া যায়নি সেগুলো পূরণ করুন।"
                : "Please provide only the missing required details."}
            </p>

            {listingData.crop_id === null && (
              <label className="block text-sm">
                {language === "bn" ? "ফসল" : "Crop"}
                <select
                  className="map-select mt-1"
                  value={clarifyCrop}
                  onChange={(event) => setClarifyCrop(event.target.value)}
                >
                  <option value="">
                    {language === "bn"
                      ? "ফসল নির্বাচন করুন"
                      : "Select a crop"}
                  </option>

                  {cropOptions.map((crop) => (
                    <option key={crop.crop_id} value={crop.crop_id}>
                      {crop.name_bn} ({crop.name_en})
                    </option>
                  ))}
                </select>
              </label>
            )}

            {listingData.quantity === null && (
              <label className="block text-sm">
                {language === "bn" ? "পরিমাণ" : "Quantity"}
                <input
                  className={`${field} mt-1 w-full`}
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={clarifyQuantity}
                  onChange={(event) =>
                    setClarifyQuantity(event.target.value)
                  }
                  placeholder="যেমন: 100"
                />
              </label>
            )}

            {listingData.selling_unit === null && (
              <label className="block text-sm">
                {language === "bn" ? "বিক্রির একক" : "Selling unit"}
                <select
                  className="map-select mt-1"
                  value={clarifyUnit}
                  onChange={(event) =>
                    setClarifyUnit(event.target.value as "kg" | "piece")
                  }
                >
                  <option value="kg">
                    {language === "bn" ? "কেজি" : "Kilogram"}
                  </option>
                  <option value="piece">
                    {language === "bn" ? "পিস" : "Piece"}
                  </option>
                </select>
              </label>
            )}

            {listingData.asking_price === null && (
              <label className="block text-sm">
                {language === "bn"
                  ? "প্রতি এককের দাম (টাকা)"
                  : "Price per unit (BDT)"}
                <input
                  className={`${field} mt-1 w-full`}
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={clarifyPrice}
                  onChange={(event) => setClarifyPrice(event.target.value)}
                  placeholder="যেমন: 50"
                />
              </label>
            )}

            <Button
              className="w-full"
              onClick={saveListingClarifications}
            >
              {language === "bn"
                ? "তথ্য নিশ্চিত করুন"
                : "Confirm details"}
            </Button>
          </div>
        )}

        {stage === "listing-photo" && (
          <div className="space-y-3">
            <p className="text-sm">
              {language === "bn"
                ? "ফসলের একটি ছবি যোগ করতে চান? এটি সম্পূর্ণ ঐচ্ছিক।"
                : "Would you like to add a crop photo? This is completely optional."}
            </p>

            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              className="block w-full text-sm"
              onChange={(event) => {
                const file = event.target.files?.[0] ?? null;

                if (file && file.size > 5 * 1024 * 1024) {
                  setError(
                    language === "bn"
                      ? "ছবির আকার ৫ MB-এর বেশি হতে পারবে না।"
                      : "The photo must not exceed 5 MB.",
                  );
                  event.target.value = "";
                  return;
                }

                setError("");
                setListingPhoto(file);
              }}
            />

            {listingPhoto && (
              <p className="text-xs text-muted-foreground">
                {language === "bn" ? "নির্বাচিত ছবি: " : "Selected photo: "}
                {listingPhoto.name}
              </p>
            )}

            <Button
              className="w-full"
              disabled={!listingPhoto}
              onClick={() => {
                setError("");
                setStage("listing-confirm");
              }}
            >
              {language === "bn" ? "ছবি ব্যবহার করুন" : "Use this photo"}
            </Button>

            <Button
              className="w-full"
              variant="outline"
              onClick={continueWithoutPhoto}
            >
              {language === "bn"
                ? "Skip — ছবি ছাড়াই এগিয়ে যান"
                : "Skip — Continue without photo"}
            </Button>
          </div>
        )}

        {stage === "listing-confirm" && listingData && (
          <div className="space-y-3">
            <h3 className="font-semibold">
              {language === "bn"
                ? "আপনার ফসলের বিজ্ঞাপন"
                : "Your crop listing"}
            </h3>

            <div className="space-y-2 rounded-lg border bg-background p-3 text-sm">
              <p>
                <b>{language === "bn" ? "ফসল:" : "Crop:"}</b>{" "}
                {cropOptions.find(
                  (crop) => crop.crop_id === listingData.crop_id,
                )?.name_bn ??
                  cropOptions.find(
                    (crop) => crop.crop_id === listingData.crop_id,
                  )?.name_en ??
                  "—"}
              </p>

              <p>
                <b>{language === "bn" ? "পরিমাণ:" : "Quantity:"}</b>{" "}
                {listingData.quantity}{" "}
                {listingData.selling_unit === "piece"
                  ? language === "bn"
                    ? "পিস"
                    : "pieces"
                  : language === "bn"
                    ? "কেজি"
                    : "kg"}
              </p>

              <p>
                <b>
                  {language === "bn"
                    ? "প্রতি এককের দাম:"
                    : "Price per unit:"}
                </b>{" "}
                ৳{listingData.asking_price}
              </p>

              {listingData.harvest_date && (
                <p>
                  <b>
                    {language === "bn"
                      ? "ফসল কাটার তারিখ:"
                      : "Harvest date:"}
                  </b>{" "}
                  {listingData.harvest_date}
                </p>
              )}

              {listingData.available_from && (
                <p>
                  <b>
                    {language === "bn"
                      ? "বিক্রি শুরু:"
                      : "Available from:"}
                  </b>{" "}
                  {listingData.available_from}
                </p>
              )}

              {listingData.expires_at && (
                <p>
                  <b>
                    {language === "bn"
                      ? "বিজ্ঞাপনের শেষ তারিখ:"
                      : "Listing expires:"}
                  </b>{" "}
                  {listingData.expires_at}
                </p>
              )}

              <p>
                <b>{language === "bn" ? "ছবি:" : "Photo:"}</b>{" "}
                {listingPhoto
                  ? language === "bn"
                    ? "যোগ করা হবে"
                    : "Will be uploaded"
                  : language === "bn"
                    ? "ছাড়া"
                    : "None"}
              </p>
            </div>

            <p className="text-xs text-muted-foreground">
              {language === "bn"
                ? "প্রকাশ করার আগে তথ্যগুলো ভালোভাবে দেখে নিন।"
                : "Please review all details before publishing."}
            </p>

            <Button
              className="w-full"
              onClick={publishVoiceListing}
              disabled={listingBusy}
            >
              {language === "bn"
                ? "বিজ্ঞাপন প্রকাশ করুন"
                : "Publish listing"}
            </Button>

            <Button
              className="w-full"
              variant="outline"
              onClick={() => setStage("listing-review")}
            >
              {language === "bn" ? "ফিরে যান" : "Go back"}
            </Button>
          </div>
        )}

        {stage === "listing-publishing" && (
          <p className="text-sm">
            {language === "bn"
              ? "আপনার বিজ্ঞাপন তৈরি হচ্ছে। অনুগ্রহ করে অপেক্ষা করুন..."
              : "Your listing is being created. Please wait..."}
          </p>
        )}

        {stage === "listing-success" && (
          <div className="space-y-3">
            <p className="text-sm font-medium text-green-600">
              {listingResult}
            </p>

            <Button
              className="w-full"
              onClick={() => reset(true)}
            >
              <RotateCcw />
              {language === "bn"
                ? "আবার সেবা বেছে নিন"
                : "Choose another service"}
            </Button>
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
            <option value="">{t("Best available voice")}</option>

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
          onClick={
            stage === "listing-record"
              ? startListingRecording
              : startListening
          }
          disabled={
            !voiceSupported ||
            stage === "done" ||
            stage === "listing-review" ||
            stage === "listing-clarify" ||
            stage === "listing-photo" ||
            stage === "listing-confirm" ||
            stage === "listing-publishing" ||
            stage === "listing-success"
          }
        >
          {listening ? <Square /> : <Mic />}

          {language === "bn"
            ? listening
              ? "শুনছি… থামাতে চাপুন"
              : stage === "listing-record"
                ? "কথা বলা শুরু করুন"
                : voiceSupported
                  ? "বলতে মাইক্রোফোনে চাপুন"
                  : "কণ্ঠস্বর এই ব্রাউজারে নেই"
            : listening
              ? "Listening… Press to stop"
              : stage === "listing-record"
                ? "Start speaking"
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
