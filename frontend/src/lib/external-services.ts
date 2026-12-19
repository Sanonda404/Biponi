// Partner services outside Biponi: loans, savings, insurance and farm supplies. BRAC is the first
// partner. Each link is an official brac.net page that was opened and checked on 18 December
// 2026 (see docs/external-services.md); none is made up, and none is an application form:
// the descriptions say what the page really is. A build setting (VITE_BRAC_*) can replace a
// link, e.g. when BRAC publishes a better page; an invalid setting falls back to the checked
// page. Biponi sends nothing about the person to these sites (no query string, no referrer).

export type ServiceAudience = "farmer" | "buyer";
export type ServiceIcon = "microfinance" | "loan" | "savings" | "seeds" | "insurance";
export type ServiceSection = "finance" | "supplies";

export interface ExternalService {
  id: string;
  section: ServiceSection;
  partner: "BRAC";
  title: string;
  provider: string;
  /** What the person will find there, honestly (information, not an application). */
  description: string;
  /** What kind of page opens: shown on the card. */
  pageKind: "Information page" | "Article";
  /** The checked official page. */
  url: string;
  /** Optional build setting that replaces `url`. */
  envKey?: "VITE_BRAC_MICROFINANCE_URL" | "VITE_BRAC_SAVINGS_URL" | "VITE_BRAC_SEEDS_AGRO_URL" | "VITE_BRAC_INSURANCE_URL";
  audiences: readonly ServiceAudience[];
  icon: ServiceIcon;
}

export const EXTERNAL_SERVICES: readonly ExternalService[] = [
  {
    id: "brac-microfinance",
    section: "finance",
    partner: "BRAC",
    title: "BRAC Microfinance",
    provider: "BRAC",
    description: "BRAC's microfinance programme in Bangladesh: loans, savings and microinsurance. To apply, contact a BRAC branch.",
    pageKind: "Information page",
    url: "https://www.brac.net/program/microfinance/",
    envKey: "VITE_BRAC_MICROFINANCE_URL",
    audiences: ["farmer", "buyer"],
    icon: "microfinance",
  },
  {
    id: "brac-agri-loan",
    section: "finance",
    partner: "BRAC",
    title: "Agricultural loans",
    provider: "BRAC Microfinance",
    description: "How BRAC's seasonal loans for farmers work: repaid after the harvest. Amounts and branches may have changed since it was written.",
    pageKind: "Article",
    url: "https://www.brac.net/stay-informed/the-good-feed/putting-farmers-first-introducing-seasonal-loans-from-brac-microfinance/",
    audiences: ["farmer"],
    icon: "loan",
  },
  {
    id: "brac-savings",
    section: "finance",
    partner: "BRAC",
    title: "BRAC Savings",
    provider: "BRAC Microfinance",
    description: "BRAC has no separate savings page: this opens the microfinance programme page, which describes its savings services.",
    pageKind: "Information page",
    url: "https://www.brac.net/program/microfinance/",
    envKey: "VITE_BRAC_SAVINGS_URL",
    audiences: ["farmer", "buyer"],
    icon: "savings",
  },
  {
    id: "brac-insurance",
    section: "finance",
    partner: "BRAC",
    title: "BRAC Insurance",
    provider: "BRAC Microfinance",
    description: "How BRAC offers crop insurance to farmers through its microfinance programme.",
    pageKind: "Article",
    url: "https://www.brac.net/stay-informed/the-good-feed/scaling-up-crop-insurance-to-tackle-the-global-food-crisis-insights-from-bangladesh/",
    envKey: "VITE_BRAC_INSURANCE_URL",
    audiences: ["farmer"],
    icon: "insurance",
  },
  {
    id: "brac-seeds",
    section: "supplies",
    partner: "BRAC",
    title: "BRAC Seeds & Agro",
    provider: "BRAC Seed & Agro Enterprise",
    description: "Seeds, fertilisers and other farm inputs from BRAC's agricultural enterprise. Company information; buy through their dealers.",
    pageKind: "Information page",
    url: "https://www.brac.net/program/brac-seed-and-agro",
    envKey: "VITE_BRAC_SEEDS_AGRO_URL",
    audiences: ["farmer"],
    icon: "seeds",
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

export type ServiceEnv = Partial<Record<NonNullable<ExternalService["envKey"]>, string | undefined>>;

/** The build settings (empty when there are none, e.g. under the test runner). */
function buildEnv(): ServiceEnv {
  const env = (import.meta as { env?: ServiceEnv }).env;
  return env ?? {};
}

export interface ServiceLink {
  service: ExternalService;
  /** The page to open: a valid build setting, otherwise the checked official page. */
  url: string;
}

export function serviceLink(service: ExternalService, env: ServiceEnv = buildEnv()): ServiceLink {
  const configured = service.envKey ? safeExternalUrl(env[service.envKey]) : null;
  return { service, url: configured ?? service.url };
}

export function serviceLinks(audience: ServiceAudience, env: ServiceEnv = buildEnv()): ServiceLink[] {
  return EXTERNAL_SERVICES.filter((service) => service.audiences.includes(audience)).map((service) =>
    serviceLink(service, env),
  );
}

export const SECTION_TITLES: Record<ServiceSection, { title: string; body: string }> = {
  finance: { title: "Financial services", body: "Loans, savings, microfinance and insurance." },
  supplies: { title: "Agricultural supplies", body: "Seeds, fertilisers and other farm inputs." },
};

/** The services of one section for one audience, in display order. */
export function sectionLinks(section: ServiceSection, audience: ServiceAudience, env?: ServiceEnv): ServiceLink[] {
  return serviceLinks(audience, env).filter((link) => link.service.section === section);
}
