// Partner services outside Biponi (BRAC): loans, savings, seeds and insurance. Biponi does not
// invent their addresses: each link comes from a build setting (VITE_BRAC_*, see
// docs/external-services.md). A service whose address is not set, or is not a valid https
// address, is shown as "coming soon" and links nowhere.

export type ServiceAudience = "farmer" | "buyer";
export type ServiceIcon = "loan" | "savings" | "seeds" | "insurance";

export interface ExternalService {
  id: string;
  /** The build setting that holds the service's address. */
  envKey: "VITE_BRAC_MICROFINANCE_URL" | "VITE_BRAC_SAVINGS_URL" | "VITE_BRAC_SEEDS_AGRO_URL" | "VITE_BRAC_INSURANCE_URL";
  title: string;
  provider: string;
  description: string;
  audience: ServiceAudience;
  icon: ServiceIcon;
}

export const EXTERNAL_SERVICES: readonly ExternalService[] = [
  {
    id: "brac-loan",
    envKey: "VITE_BRAC_MICROFINANCE_URL",
    title: "Agricultural Loan",
    provider: "BRAC Microfinance",
    description: "Loans for seeds, inputs and farm work.",
    audience: "farmer",
    icon: "loan",
  },
  {
    id: "brac-savings",
    envKey: "VITE_BRAC_SAVINGS_URL",
    title: "Savings",
    provider: "BRAC Savings",
    description: "Put money aside from each harvest.",
    audience: "farmer",
    icon: "savings",
  },
  {
    id: "brac-seeds",
    envKey: "VITE_BRAC_SEEDS_AGRO_URL",
    title: "Buy Seeds & Fertilizers",
    provider: "BRAC Seeds & Agro",
    description: "Quality seeds and fertilizers for your next crop.",
    audience: "farmer",
    icon: "seeds",
  },
  {
    id: "brac-insurance",
    envKey: "VITE_BRAC_INSURANCE_URL",
    title: "Business Insurance",
    provider: "BRAC",
    description: "Protect your trading business.",
    audience: "buyer",
    icon: "insurance",
  },
];

/**
 * The address to open, or null: only an absolute https address without a user name or
 * password is accepted (no javascript:, data:, http: or relative links).
 */
export function safeExternalUrl(value: string | null | undefined): string | null {
  const text = value?.trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
  return url.toString();
}

export type ServiceEnv = Partial<Record<ExternalService["envKey"], string | undefined>>;

/** The build settings (empty when there are none, e.g. under the test runner). */
function buildEnv(): ServiceEnv {
  const env = (import.meta as { env?: ServiceEnv }).env;
  return env ?? {};
}

export interface ServiceLink {
  service: ExternalService;
  /** Null when the address is not configured (the button is disabled). */
  url: string | null;
}

export function serviceLinks(audience: ServiceAudience, env: ServiceEnv = buildEnv()): ServiceLink[] {
  return EXTERNAL_SERVICES.filter((service) => service.audience === audience).map((service) => ({
    service,
    url: safeExternalUrl(env[service.envKey]),
  }));
}
