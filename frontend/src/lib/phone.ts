// Bangladeshi mobile numbers in the E.164 form Firebase uses (+8801XXXXXXXXX).
// Must stay identical to BD_PHONE_PATTERN in backend/src/schemas/user.py.
export const BD_PHONE_PATTERN = /^\+8801[3-9]\d{8}$/;

const BANGLA_DIGITS = "০১২৩৪৫৬৭৮৯";

/**
 * Normalise what a person typed into +8801XXXXXXXXX, or return null if it is not a
 * valid Bangladeshi mobile number. Accepts 01XXXXXXXXX, +8801XXXXXXXXX, 8801XXXXXXXXX
 * and 008801XXXXXXXXX, with spaces/dashes and Bangla digits.
 */
export function normalizeBangladeshPhone(input: string): string | null {
  const ascii = [...input]
    .map((char) => {
      const digit = BANGLA_DIGITS.indexOf(char);
      return digit >= 0 ? String(digit) : char;
    })
    .join("");
  const compact = ascii.replace(/[\s\-().]/g, "");

  let candidate: string;
  if (/^01\d{9}$/.test(compact)) candidate = `+88${compact}`;
  else if (/^\+8801\d{9}$/.test(compact)) candidate = compact;
  else if (/^8801\d{9}$/.test(compact)) candidate = `+${compact}`;
  else if (/^008801\d{9}$/.test(compact)) candidate = `+${compact.slice(2)}`;
  else return null;

  return BD_PHONE_PATTERN.test(candidate) ? candidate : null;
}

/** +8801712345678 -> 01712-345678 (local format people recognise). */
export function formatBangladeshPhone(e164: string): string {
  return BD_PHONE_PATTERN.test(e164) ? `0${e164.slice(4, 8)}-${e164.slice(8)}` : e164;
}
