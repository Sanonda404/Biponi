import type {
  ApiUser,
  BuyerProfile,
  BuyerProfileInput,
  BuyerType,
  PreferredLanguage,
  UserUpdateRequest,
} from "./api";

/** Same labels as the registration form, so the existing translations apply. */
export const BUYER_TYPES: readonly { value: BuyerType; label: string }[] = [
  { value: "retailer", label: "Retailer" },
  { value: "restaurant", label: "Restaurant" },
  { value: "chain", label: "Chain store" },
  { value: "wholesaler", label: "Wholesaler" },
  { value: "other", label: "Other" },
];

export function buyerTypeLabel(type: BuyerType | null | undefined): string | null {
  return BUYER_TYPES.find((t) => t.value === type)?.label ?? null;
}

/** Input/select style shared with the rest of the app (same as market-ui `field`). */
export const fieldClass =
  "w-full min-w-0 rounded-md border border-input bg-background px-3 py-2 text-sm transition-[color,box-shadow,border-color] focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-60 aria-[invalid=true]:border-destructive";

/** Field limits enforced by the backend (schemas/user.py BuyerProfileFields / UserUpdate). */
export const BUYER_LIMITS = {
  fullNameMin: 2,
  fullNameMax: 120,
  businessName: 150,
  tradeLicense: 50,
  deliveryAddress: 500,
} as const;

export interface BuyerAccountForm {
  fullName: string;
  preferredLanguage: PreferredLanguage;
  businessName: string;
  buyerType: BuyerType | "";
  tradeLicense: string;
  deliveryAddress: string;
}

export interface BuyerAccountChanges {
  /** PATCH /api/auth/me body, or null when the account fields are unchanged. */
  account: UserUpdateRequest | null;
  /** PUT /api/auth/me/profile body (replaces the whole profile), or null when unchanged. */
  profile: BuyerProfileInput | null;
}

const optionalText = (value: string) => value.trim() || null;

export function buyerAccountForm(user: ApiUser, profile: BuyerProfile | null): BuyerAccountForm {
  return {
    fullName: user.full_name,
    preferredLanguage: user.preferred_language ?? "bn",
    businessName: profile?.business_name ?? "",
    buyerType: profile?.buyer_type ?? "",
    tradeLicense: profile?.trade_license_no ?? "",
    deliveryAddress: profile?.delivery_address ?? "",
  };
}

/**
 * Validate the settings form and work out which requests are needed. Returns an error
 * message (a translation key) when the form is invalid. Role and phone are never sent:
 * the backend does not allow changing them.
 */
export function buyerAccountChanges(
  user: ApiUser,
  profile: BuyerProfile | null,
  form: BuyerAccountForm,
): BuyerAccountChanges | string {
  const name = form.fullName.trim();
  if (name.length < BUYER_LIMITS.fullNameMin) return "Enter your full name.";
  if (name.length > BUYER_LIMITS.fullNameMax) return "Your name is too long.";
  if (form.businessName.trim().length > BUYER_LIMITS.businessName) return "The business name is too long.";
  if (form.tradeLicense.trim().length > BUYER_LIMITS.tradeLicense) return "The trade license number is too long.";
  if (form.deliveryAddress.trim().length > BUYER_LIMITS.deliveryAddress) return "The delivery address is too long.";
  if (form.buyerType && !BUYER_TYPES.some((t) => t.value === form.buyerType)) return "Choose a valid buyer type.";

  const account: UserUpdateRequest = {};
  if (name !== user.full_name) account.full_name = name;
  if (form.preferredLanguage !== user.preferred_language) account.preferred_language = form.preferredLanguage;

  const next: BuyerProfileInput = {
    business_name: optionalText(form.businessName),
    buyer_type: form.buyerType || null,
    trade_license_no: optionalText(form.tradeLicense),
    delivery_address: optionalText(form.deliveryAddress),
  };
  const profileChanged =
    next.business_name !== (profile?.business_name ?? null) ||
    next.buyer_type !== (profile?.buyer_type ?? null) ||
    next.trade_license_no !== (profile?.trade_license_no ?? null) ||
    next.delivery_address !== (profile?.delivery_address ?? null);

  return {
    account: Object.keys(account).length ? account : null,
    profile: profileChanged ? next : null,
  };
}
