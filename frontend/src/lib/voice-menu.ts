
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
    {
      id: 1,
      label: "ফসলের সুপারিশ",
      spoken: "আপনার জমির জন্য উপযুক্ত ফসলের সুপারিশ",
    },
    {
      id: 2,
      label: "ফসলের বাজারদর পূর্বাভাস",
      spoken: "ফসলের বাজারদরের পূর্বাভাস",
    },{
  id: 3,
  label: "কণ্ঠে নতুন ফসলের বিজ্ঞাপন তৈরি",
  spoken: "কথা বলে নতুন ফসল বিক্রির বিজ্ঞাপন তৈরি করুন",
},
  ],

  buyer: [
    {
      id: 1,
      label: "ফসলের বর্তমান বাজারদার",
      spoken: "ফসলের বর্তমান বাজারদার",
    },
    {
      id: 2,
      label: "ড্রাইভার এখন কোথায়",
      spoken: "আপনার পণ্যের ড্রাইভারের অবস্থান",
      needsDistrict: true,
      needsId: true,
    },
    {
      id: 3,
      label: "পছন্দের ফসল খুঁজুন",
      spoken: "আপনার পছন্দের ফসল খোঁজা",
    },
    {
      id: 4,
      label: "ফসলের নমুনা চাইুন",
      spoken: "কৃষকের কাছে ফসলের নমুনা চাওয়া",
    },
    {
      id: 5,
      label: "গ্রুপ কেনাকাটা",
      spoken: "গ্রুপ কেনাকাটার সুবিধা",
    },
  ],

  driver: [
    {
      id: 1,
      label: "নতুন ডেলিভারির কাজ",
      spoken: "নতুন ডেলিভারির কাজ",
    },
    {
      id: 2,
      label: "চলমান ট্রিপের অবস্থান",
      spoken: "চলমান ট্রিপের অবস্থান",
    },
    {
      id: 3,
      label: "ভাড়ার প্রস্তাব দিন",
      spoken: "ক্রেতাকে ভাড়ার প্রস্তাব দেওয়া",
    },
    {
      id: 4,
      label: "ভাড়া অনুমোদনের অবস্থা",
      spoken: "ভাড়া অনুমোদনের অবস্থা",
    },
    {
      id: 5,
      label: "ডেলিভারি সম্পন্ন করুন",
      spoken: "ডেলিভারি সম্পন্ন করা",
    },
  ],
};

export function getVoiceService(
  role: Role,
  choice: number,
): VoiceService | undefined {
  return voiceMenus[role].find(
    (service) => service.id === choice,
  );
}
