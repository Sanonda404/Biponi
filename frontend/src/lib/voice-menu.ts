import type { Role } from "./market";

export type VoiceService = {
  id: number;
  label: string;
  spoken: string;
  needsDistrict?: boolean;
  needsId?: boolean;
};

export const voiceMenus: Record<Role, VoiceService[]> = {
  farmer: [
    { id: 1, label: "ফসলের বর্তমান বাজারদার", spoken: "আপনার ফসলের বর্তমান বাজার জানতে এক চাপুন" },
    {
      id: 2,
      label: "ড্রাইভার এখন কোথায়",
      spoken: "ড্রাইভার এখন কোথায় আছে, তা জানতে দুই চাপুন",
      needsDistrict: true,
      needsId: true,
    },
    {
      id: 3,
      label: "গত বছরের ফসল বিশ্লেষণ",
      spoken: "আপনার জমিতে আগের বছর কোন ফসল ভালো হয়েছে, আমাদের এআই বিশ্লেষণে জানতে তিন চাপুন",
      needsDistrict: true,
    },
    {
      id: 4,
      label: "ক্রেতার ক্রয় প্রস্তাব",
      spoken: "আপনার ফসলের ক্রয় প্রস্তাব জানতে চার চাপুন",
    },
    { id: 5, label: "নমুনার অনুরোধ", spoken: "ক্রেতার নমুনার অনুরোধ জানতে পাঁচ চাপুন" },
  ],
  buyer: [
    { id: 1, label: "ফসলের বর্তমান বাজারদার", spoken: "ফসলের বর্তমান বাজারদার জানতে এক চাপুন" },
    {
      id: 2,
      label: "ড্রাইভার এখন কোথায়",
      spoken: "আপনার পণ্যের ড্রাইভার এখন কোথায় আছে, তা জানতে দুই চাপুন",
      needsDistrict: true,
      needsId: true,
    },
    { id: 3, label: "পছন্দের ফসল খুঁজুন", spoken: "আপনার পছন্দের ফসল খুঁজতে তিন চাপুন" },
    { id: 4, label: "ফসলের নমুনা চাইুন", spoken: "কৃষকের কাছে ফসলের নমুনা চাইতে চার চাপুন" },
    { id: 5, label: "গ্রুপ কেনাকাটা", spoken: "অন্য ক্রেতাদের সঙ্গে একসঙ্গে কিনতে পাঁচ চাপুন" },
  ],
  driver: [
    { id: 1, label: "নতুন ডেলিভারির কাজ", spoken: "নতুন ডেলিভারির কাজ দেখতে এক চাপুন" },
    { id: 2, label: "চলমান ট্রিপের অবস্থান", spoken: "চলমান ট্রিপের অবস্থান জানতে দুই চাপুন" },
    { id: 3, label: "ভাড়ার প্রস্তাব দিন", spoken: "ক্রেতাকে নতুন ভাড়ার প্রস্তাব দিতে তিন চাপুন" },
    {
      id: 4,
      label: "ভাড়া অনুমোদনের অবস্থা",
      spoken: "ক্রেতা আপনার ভাড়া মেনে নিয়েছে কি না, জানতে চার চাপুন",
    },
    { id: 5, label: "ডেলিভারি সম্পন্ন করুন", spoken: "আপনার ডেলিভারি সম্পন্ন করতে পাঁচ চাপুন" },
  ],
};

const spokenNumbers: Record<string, number> = {
  "1": 1,
  "১": 1,
  এক: 1,
  "2": 2,
  "২": 2,
  দুই: 2,
  "3": 3,
  "৩": 3,
  তিন: 3,
  "4": 4,
  "৪": 4,
  চার: 4,
  "5": 5,
  "৫": 5,
  পাঁচ: 5,
};

export function parseVoiceChoice(transcript: string): number | null {
  const words = transcript
    .toLowerCase()
    .replace(/[.,!?।]/g, " ")
    .trim()
    .split(/\s+/);
  for (const word of words) {
    const choice = spokenNumbers[word];
    if (choice) return choice;
  }
  return null;
}

export function getVoiceService(role: Role, choice: number): VoiceService | undefined {
  return voiceMenus[role].find((service) => service.id === choice);
}
