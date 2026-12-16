import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { AgentNavbar } from "../../components/agent/AgentNavbar";
import { useLanguage } from "../../components/language-context";
import { districtAgentApi } from "../../api/districtAgentApi";
import type { DistrictAgentProfile } from "../../types/districtAgent";

export function AgentDashboardPage() {
  const { t, language } = useLanguage();
  const [profile, setProfile] = useState<DistrictAgentProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    districtAgentApi
      .getMe()
      .then((data) => {
        if (active) setProfile(data);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to load profile.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const districtName = profile
    ? language === "bn"
      ? profile.district_name_bn || profile.district?.bn || profile.district_name_en
      : profile.district_name_en || profile.district?.en || profile.district_name_bn
    : "";

  return (
    <div className="min-h-dvh bg-background">
      <AgentNavbar />
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6">
        <h1 className="font-display text-2xl font-bold">{t("Dashboard")}</h1>

        {loading && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("Loading…")}
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 p-3 text-sm text-destructive">
            {t(error)}
          </p>
        )}

        {profile && (
          <section className="rounded-lg border bg-card p-5 shadow-sm">
            <h2 className="text-base font-semibold">{t("Agent Profile")}</h2>
            <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">{t("Name")}</dt>
                <dd className="font-medium">{profile.name}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("Assigned District")}</dt>
                <dd className="font-medium">{districtName}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("Phone")}</dt>
                <dd className="font-medium">{profile.phone_number}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t("Status")}</dt>
                <dd className="font-medium">
                  {profile.is_active ? t("Active") : t("Inactive")}
                </dd>
              </div>
            </dl>
          </section>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <Link to="/agent/farmers" className="rounded-lg border bg-card p-4 text-sm font-medium hover:bg-muted">
            {t("Farmers")} →
          </Link>
          <Link to="/agent/listings" className="rounded-lg border bg-card p-4 text-sm font-medium hover:bg-muted">
            {t("Review Listings")} →
          </Link>
          <Link to="/agent/messages" className="rounded-lg border bg-card p-4 text-sm font-medium hover:bg-muted">
            {t("Help Farmers")} →
          </Link>
        </div>
      </main>
    </div>
  );
}