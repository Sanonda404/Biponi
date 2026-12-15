import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Handshake, Sprout, Store, Truck } from "lucide-react";
import { LanguageSelect, useLanguage } from "../language-context";
import { cn } from "../../lib/utils";
import { ViewModeSwitch } from "./ViewModeSwitch";

/**
 * The frame of the signed-out screens (sign in, registration): brand and language on top, the
 * form, then the view switch and a short note. Sign in shows a calm brand panel beside the form
 * on desktop; phones get the form alone, with nothing to scroll past.
 */
export function AuthFrame({
  children,
  footnote,
  showStory = false,
  width = "narrow",
}: {
  children: ReactNode;
  footnote?: string;
  showStory?: boolean;
  width?: "narrow" | "wide";
}) {
  const { t } = useLanguage();
  return (
    <div className="flex min-h-dvh flex-col bg-background lg:flex-row">
      {showStory && <BrandStory />}
      <div className="flex min-h-dvh flex-1 flex-col">
        <header className="pt-safe">
          <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
            <Link
              to="/login"
              className={cn("flex items-center gap-2.5 rounded-md text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", showStory && "lg:invisible")}
              aria-label={t("Biponi home")}
            >
              <span className="flex size-9 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                <Sprout className="size-5" aria-hidden />
              </span>
              <span className="font-display text-2xl font-semibold">{t("Biponi")}</span>
            </Link>
            <LanguageSelect />
          </div>
        </header>

        <main
          id="main"
          className={cn(
            "mx-auto flex w-full flex-1 flex-col px-4 pb-10 pt-2 sm:px-6",
            width === "narrow" ? "max-w-md justify-center" : "max-w-2xl",
          )}
        >
          <div className="animate-rise-in">{children}</div>
        </main>

        <footer className="pb-safe">
          <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-3 px-4 pb-6 text-center sm:px-6">
            {footnote && <p className="text-xs text-muted-foreground">{t(footnote)}</p>}
            <ViewModeSwitch />
          </div>
        </footer>
      </div>
    </div>
  );
}

function BrandStory() {
  const { t } = useLanguage();
  const points = [
    { icon: Sprout, text: "Farmers list their harvest and set their own price." },
    { icon: Store, text: "Buyers order straight from the farm, alone or as a group." },
    { icon: Truck, text: "Drivers carry it, and both sides can follow the delivery." },
  ];
  return (
    <aside className="relative hidden w-[42%] max-w-xl shrink-0 flex-col justify-between overflow-hidden bg-primary px-12 py-10 text-primary-foreground lg:flex">
      {/* Furrows: a field seen from above, drawn with plain gradients (no image to load). */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.09]"
        style={{
          backgroundImage:
            "repeating-linear-gradient(-28deg, currentColor 0 1px, transparent 1px 22px)",
        }}
      />
      <div className="relative flex items-center gap-2.5">
        <span className="flex size-9 items-center justify-center rounded-lg bg-primary-foreground text-primary">
          <Sprout className="size-5" aria-hidden />
        </span>
        <span className="font-display text-2xl font-semibold">{t("Biponi")}</span>
      </div>

      <div className="relative space-y-8">
        <h2 className="max-w-sm font-display text-4xl font-semibold leading-[1.1] text-balance">
          {t("Fair farm prices, zero middlemen")}
        </h2>
        <ul className="space-y-4 text-sm text-primary-foreground/85">
          {points.map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-start gap-3">
              <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-primary-foreground/12">
                <Icon className="size-4" aria-hidden />
              </span>
              <span className="max-w-xs">{t(text)}</span>
            </li>
          ))}
        </ul>
      </div>

      <p className="relative flex items-center gap-2 text-xs text-primary-foreground/70">
        <Handshake className="size-4" aria-hidden />
        {t("Made for farmers, buyers and drivers across Bangladesh.")}
      </p>
    </aside>
  );
}
