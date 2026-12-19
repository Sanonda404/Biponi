// A buyer's verification level, on the existing users.is_verified: false = Standard Buyer Account
// (the whole marketplace), true = Premium Verified Buyer (may also publish buy requests).
import { BadgeCheck, ShieldCheck } from "lucide-react";
import { useLanguage } from "../language-context";
import { cn } from "../../lib/utils";

export function BuyerVerificationCard({ verified, className }: { verified: boolean; className?: string }) {
  const { t } = useLanguage();
  return verified ? (
    <section
      aria-label={t("Premium Verified Buyer")}
      className={cn("flex items-start gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4", className)}
    >
      <BadgeCheck className="mt-0.5 size-6 shrink-0 text-primary" aria-hidden />
      <div>
        <h2 className="font-display text-lg font-semibold text-primary">{t("Premium Verified Buyer")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Your business is verified by your district agent. You can publish purchase posts and wholesale buying requirements.")}
        </p>
      </div>
    </section>
  ) : (
    <section
      aria-label={t("Standard Buyer Account")}
      className={cn("flex items-start gap-3 rounded-xl border bg-card p-4", className)}
    >
      <ShieldCheck className="mt-0.5 size-6 shrink-0 text-muted-foreground" aria-hidden />
      <div>
        <h2 className="font-display text-lg font-semibold">{t("Standard Buyer Account")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Your account is active. You can explore products, communicate with farmers and participate in group purchases. Complete agent verification to unlock purchase-posting privileges.")}
        </p>
      </div>
    </section>
  );
}
