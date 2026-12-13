const EN_MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

const BN_MONTHS = [
  "জানুয়ারি",
  "ফেব্রুয়ারি",
  "মার্চ",
  "এপ্রিল",
  "মে",
  "জুন",
  "জুলাই",
  "আগস্ট",
  "সেপ্টেম্বর",
  "অক্টোবর",
  "নভেম্বর",
  "ডিসেম্বর",
] as const;

export function formatMonthName(
  month: number | null | undefined,
  lang: "en" | "bn" = "en",
): string | null {
  if (month === null || month === undefined) return null;
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return lang === "bn" ? BN_MONTHS[month - 1] : EN_MONTHS[month - 1];
}

export function formatSeasonRange(
  startMonth: number | null | undefined,
  endMonth: number | null | undefined,
  lang: "en" | "bn" = "en",
): string | null {
  const start = formatMonthName(startMonth, lang);
  const end = formatMonthName(endMonth, lang);
  if (start && end) {
    return start === end ? start : `${start} – ${end}`;
  }
  return start ?? end ?? null;
}