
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
import type { Crop } from "../types/farmer";
import {
  AssistantOperation,
  type ListingHandoff,
} from "./assistant/AssistantOperation";
import { DailyUpdateView } from "./assistant/DailyUpdateView";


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
type Stage =
  | "menu"
  | "district"
  | "id"
  | "done"
  | "intent-confirmed"
  | "listing-record"
  | "listing-review"
  | "listing-clarify"
  | "listing-photo"
  | "listing-confirm"
  | "listing-publishing";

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

type FarmerOperation =
  | "best_crop"
  | "price_forecast"
  | "create_listing"
  | "negotiation_reply"
  | "bid_on_request"
  | "daily_update";

type FarmerAssistantIntentResponse = {
  operation: FarmerOperation | null;
  decision: "confirm" | "confirmed" | "rejected" | "unclear";
  reply: string;
};


type ListingRecognition = VoiceRecognition & {
  continuous?: boolean;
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
function listingDataPhotoLabel(file: File | null) {
  return (
    <p>
      <b>ছবি:</b> {file ? "যোগ করা হবে" : "ছাড়া"}
    </p>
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
  
const [pendingOperation, setPendingOperation] = useState<FarmerOperation | null>(null);

const [intentBusy, setIntentBusy] = useState(false);

const intentAbortRef = useRef<AbortController | null>(null);
    const intentTranscriptRef = useRef("");
  const [operationUtterance, setOperationUtterance] = useState<{
  id: number;
  text: string;
} | null>(null);
const [wide, setWide] = useState(false);
  
const options =
  role === "farmer" ? [] : voiceMenus[role];
  
  const greeting = assistantGreeting[language];

  const spokenMenu = options
    .map((option) => t(option.label))
    .join(language === "bn" ? "। " : ". ");

  const [listingTranscript, setListingTranscript] = useState("");
const [listingData, setListingData] = useState<VoiceListingData | null>(null);
const [cropOptions, setCropOptions] = useState<Crop[]>([]);
const [listingBusy, setListingBusy] = useState(false);
const [listingPhoto, setListingPhoto] = useState<File | null>(null);
const [listingResult, setListingResult] = useState("");

const [clarifyCrop, setClarifyCrop] = useState("");
const [clarifyQuantity, setClarifyQuantity] = useState("");
const [clarifyUnit, setClarifyUnit] = useState<"kg" | "piece">("kg");
const [clarifyPrice, setClarifyPrice] = useState("");

const keepListingListeningRef = useRef(false);
const listingTranscriptRef = useRef("");
const photoInputRef = useRef<HTMLInputElement>(null);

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
    setMessage(initialPrompt);
    }, [initialPrompt]);

  function stopSpeechAndListening() {
    recognitionRef.current?.stop();
    setListening(false);
    window.speechSynthesis?.cancel();
    keepListingListeningRef.current = false;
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

  speak(
    `${greeting} ${
      role === "farmer" ? initialPrompt : spokenMenu
    }`,
  );
  }

  function closeAssistant() {
  stopSpeechAndListening();

  intentAbortRef.current?.abort();
  intentAbortRef.current = null;
  setIntentBusy(false);

  setOpen(false);
  }

  function reset(speakMenu = true) {
    stopSpeechAndListening();
    intentAbortRef.current?.abort();
     intentAbortRef.current = null;

setIntentBusy(false);
setPendingOperation(null);
    setOperationUtterance(null);
setWide(false);

    setStage("menu");
    setSelected(null);
    setDistrict("");
    setAccountId("");
    setAnswer("");
    setTranscript("");
    setError("");
    setMessage(initialPrompt);
    setListingTranscript("");
setListingData(null);
setListingPhoto(null);
setListingResult("");
setListingBusy(false);
listingTranscriptRef.current = "";
keepListingListeningRef.current = false;

    if (speakMenu) {
  speak(
    role === "farmer"
      ? initialPrompt
      : `${initialPrompt} ${spokenMenu}`,
  );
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
    if (role === "farmer" && choice === 3) {
  void beginCropListing();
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

  async function beginCropListing() {
  stopSpeechAndListening();

  setError("");
  setListingTranscript("");
  setListingData(null);
  setListingPhoto(null);
  setListingResult("");
  setListingBusy(false);
  listingTranscriptRef.current = "";

  try {
    const crops = await farmerApi.listCrops();
    setCropOptions(crops);

    setStage("listing-record");

    const prompt =
      "আপনার ফসলের নাম, পরিমাণ, একক এবং প্রতি এককের দাম বলুন। সব তথ্য বলা শেষ হলে Done বলুন। আমি আপনার কথা শুনতে থাকব।";

    setMessage(prompt);
    speak(prompt);
  } catch {
    setError("ফসলের তালিকা লোড করা যায়নি। আবার চেষ্টা করুন।");
  }
}

function finishListingRecording() {
  keepListingListeningRef.current = false;
  recognitionRef.current?.stop();
  setListening(false);

  const finalText = listingTranscriptRef.current.trim();

  if (!finalText) {
    setError("আপনার কথা শনাক্ত করা যায়নি। আবার চেষ্টা করুন।");
    return;
  }

  setListingTranscript(finalText);
  setStage("listing-review");
  setMessage("আপনার কথাগুলো নিচে লেখা হয়েছে। প্রয়োজনে সম্পাদনা করে নিশ্চিত করুন।");
  speak("আপনার কথাগুলো লেখা হয়েছে। দেখে নিশ্চিত করুন।");
}

function startListingListening() {
  if (listening) {
    keepListingListeningRef.current = false;
    recognitionRef.current?.stop();
    setListening(false);
    return;
  }

  const speechWindow = window as SpeechWindow;
  const Recognition =
    speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;

  if (!Recognition) {
    setError("এই ব্রাউজারে কণ্ঠস্বর শনাক্ত করা যায় না।");
    return;
  }

  window.speechSynthesis?.cancel();

  listingTranscriptRef.current = "";
  setListingTranscript("");
  setError("");
  keepListingListeningRef.current = true;

  const startSession = () => {
    if (!keepListingListeningRef.current) return;

    const recognition = new Recognition() as ListingRecognition;
    recognitionRef.current = recognition;

    recognition.lang = language === "bn" ? "bn-BD" : "en-GB";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.continuous = true;

    recognition.onresult = (event) => {
      const results = event.results as unknown as ArrayLike<
        ArrayLike<{ transcript: string }>
      >;

      for (let i = 0; i < results.length; i++) {
        const recognized = results[i]?.[0]?.transcript?.trim();

        if (!recognized) continue;

        if (/\b(done|finished|that's all)\b/i.test(recognized) ||
            /শেষ|হয়ে গেছে|এই পর্যন্ত/i.test(recognized)) {
          const withoutDone = recognized
            .replace(/\b(done|finished|that's all)\b/gi, "")
            .replace(/শেষ|হয়ে গেছে|এই পর্যন্ত/g, "")
            .trim();

          if (withoutDone) {
            listingTranscriptRef.current +=
              (listingTranscriptRef.current ? " " : "") + withoutDone;
          }

          finishListingRecording();
          return;
        }

        listingTranscriptRef.current +=
          (listingTranscriptRef.current ? " " : "") + recognized;

        setListingTranscript(listingTranscriptRef.current);
      }
    };

    recognition.onerror = () => {
      if (keepListingListeningRef.current) {
        setError("শুনতে সমস্যা হয়েছে। আবার মাইক্রোফোন চাপুন।");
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
      setError("মাইক্রোফোন চালু করা যায়নি। আবার চেষ্টা করুন।");
    }
  };

  startSession();
}

async function extractListingDetails() {
  const cleanTranscript = listingTranscript.trim();

  if (cleanTranscript.length < 3) {
    setError("আরও কিছু তথ্য বলুন।");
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

    setClarifyCrop(
      data.crop_id
        ? String(data.crop_id)
        : "",
    );

    setClarifyQuantity(data.quantity ? String(data.quantity) : "");
    setClarifyUnit(data.selling_unit ?? "kg");
    setClarifyPrice(data.asking_price ? String(data.asking_price) : "");

    const hasMissingRequired =
      !data.crop_id ||
      !data.quantity ||
      !data.selling_unit ||
      !data.asking_price;

    if (hasMissingRequired) {
      setStage("listing-clarify");
      setMessage("কয়েকটি তথ্য নিশ্চিত করতে হবে। শুধু যে তথ্যগুলো অনুপস্থিত, সেগুলো পূরণ করুন।");
      speak("কয়েকটি তথ্য নিশ্চিত করতে হবে।");
    } else {
      setStage("listing-photo");
      setMessage("তথ্যগুলো বুঝতে পেরেছি। চাইলে ফসলের একটি ছবি যোগ করতে পারেন। এটি ঐচ্ছিক।");
      speak("তথ্যগুলো বুঝতে পেরেছি। আপনি কি ফসলের একটি ছবি যোগ করতে চান?");
    }
  } catch {
    setError("তথ্যগুলো বুঝতে সমস্যা হয়েছে। আবার চেষ্টা করুন।");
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
    price <= 0
  ) {
    setError("ফসল, পরিমাণ এবং দাম সঠিকভাবে পূরণ করুন।");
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
  setMessage("চাইলে ফসলের একটি ছবি যোগ করতে পারেন। ছবি দেওয়া বাধ্যতামূলক নয়।");
  speak("চাইলে ফসলের একটি ছবি যোগ করতে পারেন। না চাইলে Skip চাপুন।");
}

function continueWithoutPhoto() {
  setListingPhoto(null);
  setStage("listing-confirm");
  setMessage("এবার বিজ্ঞাপনের তথ্যগুলো দেখে প্রকাশ করার আগে নিশ্চিত করুন।");
}

async function publishVoiceListing() {
  if (
    !listingData?.crop_id ||
    !listingData.quantity ||
    !listingData.selling_unit ||
    !listingData.asking_price
  ) {
    setError("বিজ্ঞাপনের প্রয়োজনীয় তথ্য অসম্পূর্ণ।");
    return;
  }

  setListingBusy(true);
  setStage("listing-publishing");
  setError("");

  try {
    const created = await farmerApi.createListing({
      crop_id: listingData.crop_id,
      quantity_kg: listingData.quantity,
      available_qty_kg: listingData.quantity,
      selling_unit: listingData.selling_unit,
      asking_price_per_kg: listingData.asking_price,
      harvest_date: listingData.harvest_date,
      available_from: listingData.available_from,
      expires_at: listingData.expires_at,
    });

    if (listingPhoto) {
      try {
        await farmerApi.uploadListingPhoto(
          created.listing_id,
          listingPhoto,
        );

        setListingResult(
          "আপনার ফসলের বিজ্ঞাপন এবং ছবিটি সফলভাবে প্রকাশ করা হয়েছে।",
        );
      } catch {
        setListingResult(
          "আপনার ফসলের বিজ্ঞাপন প্রকাশ হয়েছে, তবে ছবিটি আপলোড করা যায়নি। পরে ছবিটি যোগ করতে পারবেন।",
        );
      }
    } else {
      setListingResult("আপনার ফসলের বিজ্ঞাপন সফলভাবে প্রকাশ করা হয়েছে।");
    }

    setStage("done");
    setMessage("আপনার বিজ্ঞাপন তৈরি হয়েছে।");
    speak("আপনার ফসলের বিজ্ঞাপন তৈরি হয়েছে।");
  } catch {
    setStage("listing-confirm");
    setError("বিজ্ঞাপন প্রকাশ করা যায়নি। তথ্যগুলো ঠিক আছে কি না দেখে আবার চেষ্টা করুন।");
  } finally {
    setListingBusy(false);
  }
      }

 
// Crop listing: the assistant has collected and validated the details, so
// hand them to the existing listing steps (photo, confirm, publish).
function handleListingReady(data: ListingHandoff, crops: Crop[]) {
  setCropOptions(crops);
  setListingData(data);
  setError("");
  setStage("listing-photo");

  const prompt =
    language === "bn"
      ? "চাইলে ফসলের একটি ছবি যোগ করতে পারেন। ছবি দেওয়া বাধ্যতামূলক নয়।"
      : "You can add a photo of the crop if you like. It is optional.";

  setMessage(prompt);
  speak(prompt);
}
  async function handleFarmerIntent(recognizedText: string) {
  if (intentBusy) return;

  const controller = new AbortController();

  intentAbortRef.current?.abort();
  intentAbortRef.current = controller;

  setIntentBusy(true);
  setError("");

  setMessage(
    language === "bn"
      ? "আপনার কথা বুঝে নিচ্ছি। একটু অপেক্ষা করুন..."
      : "Understanding your request. Please wait...",
  );

  try {
    const response = await api.post<FarmerAssistantIntentResponse>(
      "/api/farmer/assistant/intent",
      {
        transcript: recognizedText,
        pending_operation: pendingOperation,
      },
      {
        signal: controller.signal,
      },
    );

    if (controller.signal.aborted) return;

    const result = response.data;

        if (result.decision !== "confirmed") {
      setMessage(result.reply);
      speak(result.reply);
        }
    if (
      result.decision === "confirmed" &&
      result.operation
    ) {
      setPendingOperation(result.operation);
            if (intentTranscriptRef.current) {
        setOperationUtterance({
          id: Date.now(),
          text: intentTranscriptRef.current,
        });
            }
      
      setStage("intent-confirmed");
    } else if (
      result.decision === "confirm" &&
      result.operation
    ) {
      intentTranscriptRef.current = recognizedText; 
      setPendingOperation(result.operation);
      setStage("menu");
    } else if (result.decision === "rejected") {
      setPendingOperation(null);
      setStage("menu");
    } else {
      setPendingOperation(
        result.operation ?? pendingOperation,
      );
      setStage("menu");
    }
  } catch {
    if (!controller.signal.aborted) {
      const reply =
        language === "bn"
          ? "দুঃখিত, আপনার কথা বুঝতে সমস্যা হয়েছে। আবার বলুন।"
          : "Sorry, I couldn't understand your request. Please try again.";

      setError(reply);
      setMessage(reply);
      speak(reply);
    }
  } finally {
    if (intentAbortRef.current === controller) {
      intentAbortRef.current = null;
      setIntentBusy(false);
    }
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
    // Farmer operation selection is handled by Gemini.
if (role === "farmer") {
    if (stage === "intent-confirmed" && pendingOperation) {
    setOperationUtterance({ id: Date.now(), text: clean });
    return;
    }
  void handleFarmerIntent(clean);
  return;
}

// Keep the existing buyer and driver behaviour.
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
               className={`assistant-panel fixed inset-x-3 bottom-3 z-50 mx-auto flex max-h-[90vh] flex-col overflow-hidden rounded-xl border bg-card shadow-2xl sm:inset-x-auto sm:bottom-5 sm:right-5 ${
        wide
          ? "max-w-md sm:max-w-none sm:w-[min(56rem,calc(100vw_-_2.5rem))]"
          : "max-w-md sm:w-96"
      }`}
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

               {stage === "intent-confirmed" && pendingOperation && (
          <div className="space-y-3">
             {pendingOperation === "daily_update" ? (
              <DailyUpdateView
                key="daily_update"
                onMessage={(text) => {
                  setMessage(text);
                  speak(text);
                }}
                onWide={setWide}
              />
            ) : (
              <AssistantOperation
                key={pendingOperation}
                operation={pendingOperation}
                utterance={operationUtterance}
                onMessage={(text) => {
                  setMessage(text);
                  speak(text);
                }}
                onWide={setWide}
                onListingReady={handleListingReady}
              />
            )}
            

            <Button
              className="w-full"
              variant="outline"
              onClick={() => reset(true)}
            >
              {language === "bn"
                ? "আবার কথা বলুন"
                : "Start a new request"}
            </Button>
          </div>
        )} 

        {stage === "listing-record" && (
  <div className="space-y-3">
    <p className="text-sm">
      ফসলের নাম, পরিমাণ, একক এবং প্রতি এককের দাম বলুন। সব বলা শেষ হলে
      <b> Done </b> বলুন।
    </p>

    {listingTranscript && (
      <p className="rounded bg-secondary/50 p-3 text-sm">
        {listingTranscript}
      </p>
    )}

    <Button
      className="w-full"
      variant={listening ? "destructive" : "default"}
      onClick={startListingListening}
      disabled={!voiceSupported}
    >
      {listening ? <Square /> : <Mic />}
      {listening ? "শোনা বন্ধ করুন" : "কথা বলা শুরু করুন"}
    </Button>

    <Button
      className="w-full"
      variant="outline"
      onClick={finishListingRecording}
      disabled={!listingTranscript.trim()}
    >
      Done — লেখা পর্যালোচনা করুন
    </Button>
  </div>
)}

{stage === "listing-review" && (
  <div className="space-y-3">
    <label className="text-sm font-medium">
      আপনার বলা কথাগুলো — প্রয়োজনে সম্পাদনা করুন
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
      {listingBusy ? "তথ্য বিশ্লেষণ হচ্ছে..." : "নিশ্চিত করুন"}
    </Button>

    <Button
      variant="outline"
      className="w-full"
      onClick={() => setStage("listing-record")}
    >
      আবার কথা বলুন
    </Button>
  </div>
)}

{stage === "listing-clarify" && (
  <div className="space-y-3">
    <p className="text-sm font-medium">
      বিজ্ঞাপন তৈরির জন্য অনুপস্থিত তথ্যগুলো পূরণ করুন।
    </p>

    {!listingData?.crop_id && (
      <label className="block text-sm">
        ফসল নির্বাচন করুন
        <select
          className="map-select mt-1"
          value={clarifyCrop}
          onChange={(event) => setClarifyCrop(event.target.value)}
        >
          <option value="">ফসল নির্বাচন করুন</option>
          {cropOptions.map((crop) => (
            <option key={crop.crop_id} value={crop.crop_id}>
              {crop.name_bn} ({crop.name_en})
            </option>
          ))}
        </select>
      </label>
    )}

    {!listingData?.quantity && (
      <label className="block text-sm">
        পরিমাণ
        <input
          className={`${field} mt-1 w-full`}
          type="number"
          min="1"
          step="0.01"
          value={clarifyQuantity}
          onChange={(event) => setClarifyQuantity(event.target.value)}
          placeholder="যেমন: 100"
        />
      </label>
    )}

    {!listingData?.selling_unit && (
      <label className="block text-sm">
        বিক্রির একক
        <select
          className="map-select mt-1"
          value={clarifyUnit}
          onChange={(event) =>
            setClarifyUnit(event.target.value as "kg" | "piece")
          }
        >
          <option value="kg">কেজি</option>
          <option value="piece">পিস</option>
        </select>
      </label>
    )}

    {!listingData?.asking_price && (
      <label className="block text-sm">
        প্রতি এককের দাম (টাকা)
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

    <Button className="w-full" onClick={saveListingClarifications}>
      তথ্য নিশ্চিত করুন
    </Button>
  </div>
)}

{stage === "listing-photo" && (
  <div className="space-y-3">
    <p className="text-sm">
      আপনার ফসলের ছবি যোগ করতে চান? ছবি দেওয়া ঐচ্ছিক।
    </p>

    <input
      ref={photoInputRef}
      type="file"
      accept="image/jpeg,image/png,image/webp"
      className="block w-full text-sm"
      onChange={(event) => {
        const file = event.target.files?.[0] ?? null;

        if (file && file.size > 5 * 1024 * 1024) {
          setError("ছবির আকার ৫ MB-এর বেশি হতে পারবে না।");
          event.target.value = "";
          return;
        }

        setError("");
        setListingPhoto(file);
      }}
    />

    {listingPhoto && (
      <p className="text-xs text-muted-foreground">
        নির্বাচিত ছবি: {listingPhoto.name}
      </p>
    )}

    <Button
      className="w-full"
      disabled={!listingPhoto}
      onClick={() => {
        setStage("listing-confirm");
        setMessage("ছবি নির্বাচন করা হয়েছে। এবার বিজ্ঞাপনটি দেখে নিশ্চিত করুন।");
      }}
    >
      ছবি ব্যবহার করুন
    </Button>

    <Button
      className="w-full"
      variant="outline"
      onClick={continueWithoutPhoto}
    >
      Skip — ছবি ছাড়াই এগিয়ে যান
    </Button>
  </div>
)}

{stage === "listing-confirm" && listingData && (
  <div className="space-y-3">
    <h3 className="font-semibold">আপনার ফসলের বিজ্ঞাপন</h3>

    <div className="space-y-2 rounded-lg border bg-background p-3 text-sm">
      <p>
        <b>ফসল:</b>{" "}
        {cropOptions.find((crop) => crop.crop_id === listingData.crop_id)?.name_bn}
      </p>
      <p>
        <b>পরিমাণ:</b> {listingData.quantity}{" "}
        {listingData.selling_unit === "piece" ? "পিস" : "কেজি"}
      </p>
      <p>
        <b>প্রতি এককের দাম:</b> ৳{listingData.asking_price}
      </p>
      {listingData.harvest_date && (
        <p><b>ফসল কাটার তারিখ:</b> {listingData.harvest_date}</p>
      )}
      {listingDataPhotoLabel(listingPhoto)}
    </div>

    <p className="text-xs text-muted-foreground">
      প্রকাশ করলে বিজ্ঞাপনটি আপনার Biponi অ্যাকাউন্টে তৈরি হবে।
    </p>

    <Button
      className="w-full"
      onClick={publishVoiceListing}
      disabled={listingBusy}
    >
      বিজ্ঞাপন প্রকাশ করুন
    </Button>

    <Button
      className="w-full"
      variant="outline"
      onClick={() => setStage("listing-review")}
    >
      ফিরে যান
    </Button>
  </div>
)}

{stage === "listing-publishing" && (
  <p className="text-sm">আপনার বিজ্ঞাপন তৈরি হচ্ছে। অনুগ্রহ করে অপেক্ষা করুন...</p>
)}

{listingResult && stage === "done" && (
  <p className="rounded-lg bg-secondary p-3 text-sm">
    {listingResult}
  </p>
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
          disabled={
  !voiceSupported ||
  intentBusy ||
  stage === "done"
          }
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
  {role === "farmer"
    ? language === "bn"
      ? "আপনার প্রয়োজনটি স্বাভাবিকভাবে বলুন · সহচরী আপনাকে সাহায্য করবে"
      : "Tell the assistant what you need · It will guide you"
    : language === "bn"
      ? "ডেমো সহচরী · সেবা বাটনে চাপুন · কথা বলতে মাইক্রোফোনে চাপুন"
      : "Biponi Assistant · Select a service · Press the microphone to speak"}
</p>
      </footer>
    </section>
  );
  }
