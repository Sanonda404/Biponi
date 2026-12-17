/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET?: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  /** Base URL of the FastAPI backend, e.g. https://api.example.com (no trailing slash). */
  readonly VITE_API_BASE_URL?: string;
  /** "true" re-enables the mock role/account switcher in the marketplace header. */
  readonly VITE_DEMO_MODE?: string;
  /** Milestone 6: XYZ satellite tile template ({z} {x} {y}); public URL only, no secret keys. Default: Esri World Imagery. */
  readonly VITE_SATELLITE_TILE_URL?: string;
  /** Milestone 6: attribution the satellite provider requires. */
  readonly VITE_SATELLITE_ATTRIBUTION?: string;
  /** Partner services (docs/external-services.md): public https addresses; unset = "coming soon". */
  readonly VITE_BRAC_MICROFINANCE_URL?: string;
  readonly VITE_BRAC_SAVINGS_URL?: string;
  readonly VITE_BRAC_SEEDS_AGRO_URL?: string;
  readonly VITE_BRAC_INSURANCE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
