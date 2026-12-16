import { useEffect, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { AgentNavbar } from "../../components/agent/AgentNavbar";
import { Button } from "../../components/ui/button";
import { useLanguage } from "../../components/language-context";
import { districtAgentApi } from "../../api/districtAgentApi";
import type { DistrictFarmerSummary } from "../../types/districtAgent";

export function AgentFarmersPage() {
  const { t, language } = useLanguage();
  const [farmers, setFarmers] = useState<DistrictFarmerSummary[]>([]);
  const [tab, setTab] = useState<"pending" | "all">("pending");
  const [loading, setLoading] = useState(true);
  const [verifyingId, setVerifyingId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    districtAgentApi
      .listFarmers()
      .then((rows) => {
        if (active) setFarmers(rows);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load farmers.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleVerify(farmerId: string) {
    if (verifyingId) return;
    setVerifyingId(farmerId);
    setError("");
    try {
      const updated = await districtAgentApi.verifyFarmer(farmerId);
      setFarmers((prev) =>
        prev.map((f) => (f.user_id === farmerId ? updated : f)),
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not verify farmer.");
    } finally {
      setVerifyingId(null);
    }
  }

  const visibleFarmers =
    tab === "pending" ? farmers.filter((f) => !f.is_verified) : farmers;

  return (
    <div className="min-h-dvh bg-background">
      <AgentNavbar />
      <main className="mx-auto max-w-4xl space-y-5 px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="font-display text-2xl font-bold">{t("Farmers")}</h1>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant={tab === "pending" ? "default" : "outline"}
              onClick={() => setTab("pending")}
            >
              {t("Pending Verifications")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant={tab === "all" ? "default" : "outline"}
              onClick={() => setTab("all")}
            >
              {t("All District Farmers")}
            </Button>
          </div>
        </div>

        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            {t(error)}
          </p>
        )}

        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("Loading…")}
          </div>
        ) : visibleFarmers.length === 0 ? (
          <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
            {t("No farmers found.")}
          </p>
        ) : (
          <div className="space-y-3">
            {visibleFarmers.map((farmer) => {
              const upazila =
                language === "bn"
                  ? farmer.upazila_name_bn || farmer.upazila?.bn || farmer.upazila_name_en
                  : farmer.upazila_name_en || farmer.upazila?.en || farmer.upazila_name_bn;
              const union =
                language === "bn"
                  ? farmer.union_name_bn || farmer.union?.bn || farmer.union_name_en
                  : farmer.union_name_en || farmer.union?.en || farmer.union_name_bn;

              return (
                <div
                  key={farmer.user_id}
                  className="flex flex-wrap items-center justify-between gap-4 rounded-lg border bg-card p-4"
                >
                  <div className="space-y-1 text-sm">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{farmer.full_name}</span>
                      <span className="rounded-full bg-secondary px-2 py-0.5 text-xs">
                        {farmer.is_verified ? t("Verified") : t("Unverified")}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {farmer.phone}
                      {upazila ? ` · ${upazila}` : ""}
                      {union ? ` · ${union}` : ""}
                      {farmer.avg_rating != null ? ` · ${t("Rating")}: ${farmer.avg_rating}` : ""}
                    </p>
                  </div>

                  {!farmer.is_verified && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={verifyingId === farmer.user_id}
                      onClick={() => void handleVerify(farmer.user_id)}
                    >
                      {verifyingId === farmer.user_id ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="size-4" />
                      )}
                      {t("Verify")}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}