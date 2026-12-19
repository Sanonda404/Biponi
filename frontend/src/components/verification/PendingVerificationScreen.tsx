// A new farmer (or farm) waiting for their district agent: shown instead of the app until the
// agent verifies the account (the server decides: users.verification_pending). The farmer API
// refuses them meanwhile, so this is not only a screen.
import { useEffect, useState } from "react";
import { Clock, Loader2, Phone, RefreshCw, Sprout, UserCheck } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { SignOutButton } from "../guard/auth-guards";
import { useAuth } from "../../hooks/use-auth";
import { authApi } from "../../lib/api";
import { farmerHelpApi } from "../../api/farmerHelpApi";
import { transportApi } from "../../lib/transport-api";
import type { DistrictAgentInfo } from "../../types/districtAgent";

const VERIFICATION_REF = "account_verification";

export function PendingVerificationScreen() {
  const { t } = useLanguage();
  const { applyAccount } = useAuth();
  const [agent, setAgent] = useState<DistrictAgentInfo | null>(null);
  const [rejection, setRejection] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [stillPending, setStillPending] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    farmerHelpApi.getMyDistrictAgent(controller.signal).then(setAgent).catch(() => setAgent(null));
    // The agent's most recent "not approved" reason, if any (sent as a notification).
    transportApi
      .notifications({ page_size: 20 }, controller.signal)
      .then((page) => {
        const note = page.items.find((n) => n.ref_type === VERIFICATION_REF && n.title === "Verification not approved yet");
        setRejection(note?.body ?? null);
      })
      .catch(() => setRejection(null));
    return () => controller.abort();
  }, []);

  async function check() {
    setChecking(true);
    setStillPending(false);
    try {
      const account = await authApi.me();
      applyAccount(account); // verified: the guard lets the farmer in
      if (account.user.verification_pending) setStillPending(true);
    } catch {
      setStillPending(true);
    } finally {
      setChecking(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-secondary/40 px-4 py-10">
      <div className="w-full max-w-md space-y-5 rounded-2xl border bg-card p-6 text-center shadow-sm">
        <span className="mx-auto flex size-12 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <Sprout className="size-7" aria-hidden />
        </span>
        <div className="space-y-2">
          <h1 className="font-display text-2xl font-semibold">{t("Waiting for Agent Verification")}</h1>
          <p className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/15 px-3 py-1 text-xs font-semibold text-amber-800 dark:text-amber-300">
            <Clock className="size-3.5" aria-hidden />
            {t("Status")}: {t("Pending verification")}
          </p>
          <p className="text-sm text-muted-foreground">
            {t("Your registration was successful. Your account is awaiting verification by your assigned district agent. You will be able to access Biponi once your account has been verified.")}
          </p>
        </div>

        <div className="space-y-1.5 rounded-xl border bg-secondary/30 p-3 text-left text-sm">
          <p className="flex items-center gap-2 font-semibold">
            <UserCheck className="size-4 text-primary" aria-hidden />
            {t("Your district agent will review your account.")}
          </p>
          {agent ? (
            <p className="text-muted-foreground">
              {agent.name}
              {" · "}
              <a href={`tel:${agent.phone_number}`} className="inline-flex items-center gap-1 text-primary hover:underline">
                <Phone className="size-3.5" aria-hidden />
                <span className="tabular">{agent.phone_number}</span>
              </a>
            </p>
          ) : (
            <p className="text-muted-foreground">{t("An agent will be assigned to your district.")}</p>
          )}
        </div>

        {rejection && (
          <div role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-left text-sm">
            <p className="font-semibold text-destructive">{t("Verification not approved yet")}</p>
            <p className="mt-1">{rejection}</p>
            <p className="mt-1 text-muted-foreground">
              {t("Please correct this with your district agent; they will check your account again.")}
            </p>
          </div>
        )}

        {stillPending && <p role="status" className="text-sm text-muted-foreground">{t("Still waiting for verification.")}</p>}

        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" onClick={() => void check()} disabled={checking}>
            {checking ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RefreshCw className="size-4" aria-hidden />}
            {t("Check Verification Status")}
          </Button>
          <SignOutButton />
        </div>
      </div>
    </div>
  );
}
