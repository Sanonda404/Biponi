import type {
  ApiUser,
  FarmerProfile,
  FarmerProfileInput,
  PreferredLanguage,
  UserUpdateRequest,
} from "../types/types";

export const FARMER_LIMITS = {
  fullNameMin: 1,
  fullNameMax: 120,
  landSizeMax: 999999.99,
  maxCrops: 20,
} as const;

export interface FarmerAccountForm {
  fullName: string;
  preferredLanguage: PreferredLanguage;
  hasSmartphone: boolean;
  unionId: string;
  landSizeDecimal: string;
  mainCropsInput: string;
  usesInformalCredit: boolean;
}

export interface AccountSaveChanges {
  account: UserUpdateRequest | null;
  profile: FarmerProfileInput | null;
}

export function parseCropsList(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ).slice(0, FARMER_LIMITS.maxCrops);
}

export function farmerAccountForm(
  user: ApiUser,
  profile: FarmerProfile | null,
): FarmerAccountForm {
  return {
    fullName: user.full_name ?? "",
    preferredLanguage: user.preferred_language === "en" ? "en" : "bn",
    hasSmartphone: Boolean(user.has_smartphone),
    unionId: user.union_id !== null && user.union_id !== undefined ? String(user.union_id) : "",
    landSizeDecimal:
      profile?.land_size_decimal !== null && profile?.land_size_decimal !== undefined
        ? String(profile.land_size_decimal)
        : "",
    mainCropsInput: profile?.main_crops?.join(", ") ?? "",
    usesInformalCredit: Boolean(profile?.uses_informal_credit),
  };
}

export function farmerAccountChanges(
  user: ApiUser,
  profile: FarmerProfile | null,
  form: FarmerAccountForm,
): AccountSaveChanges | string {
  const trimmedName = form.fullName.trim();
  if (trimmedName.length < FARMER_LIMITS.fullNameMin) {
    return "Full name is required.";
  }
  if (trimmedName.length > FARMER_LIMITS.fullNameMax) {
    return "Full name must be 120 characters or fewer.";
  }

  let parsedUnionId: number | null = null;
  if (form.unionId.trim() !== "") {
    const u = Number(form.unionId.trim());
    if (!Number.isInteger(u) || u <= 0) {
      return "Union ID must be a positive whole number.";
    }
    parsedUnionId = u;
  }

  let parsedLandSize: number | null = null;
  if (form.landSizeDecimal.trim() !== "") {
    const land = Number(form.landSizeDecimal.trim());
    if (!Number.isFinite(land) || land < 0) {
      return "Land size must be 0 or a positive number.";
    }
    if (land > FARMER_LIMITS.landSizeMax) {
      return "Land size exceeds the maximum allowed value.";
    }
    parsedLandSize = Number(land.toFixed(2));
  }

  const parsedCrops = parseCropsList(form.mainCropsInput);
  const currentCrops = profile?.main_crops ?? [];
  const cropsChanged =
    parsedCrops.length !== currentCrops.length ||
    parsedCrops.some((crop, idx) => crop !== currentCrops[idx]);

  const currentLand =
    profile?.land_size_decimal !== null && profile?.land_size_decimal !== undefined
      ? Number(profile.land_size_decimal)
      : null;
  const landChanged = parsedLandSize !== currentLand;
  const creditChanged = form.usesInformalCredit !== Boolean(profile?.uses_informal_credit);

  const account: UserUpdateRequest = {};
  let hasAccountChanges = false;

  if (trimmedName !== user.full_name) {
    account.full_name = trimmedName;
    hasAccountChanges = true;
  }
  if (form.preferredLanguage !== (user.preferred_language ?? "bn")) {
    account.preferred_language = form.preferredLanguage;
    hasAccountChanges = true;
  }
  if (form.hasSmartphone !== Boolean(user.has_smartphone)) {
    account.has_smartphone = form.hasSmartphone;
    hasAccountChanges = true;
  }
  if (parsedUnionId !== (user.union_id ?? null)) {
    account.union_id = parsedUnionId;
    hasAccountChanges = true;
  }

  let profileChanges: FarmerProfileInput | null = null;
  if (landChanged || cropsChanged || creditChanged) {
    profileChanges = {
      land_size_decimal: parsedLandSize,
      main_crops: parsedCrops,
      uses_informal_credit: form.usesInformalCredit,
    };
  }

  return {
    account: hasAccountChanges ? account : null,
    profile: profileChanges,
  };
}