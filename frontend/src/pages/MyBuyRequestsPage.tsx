import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Loader2, MapPin, PlusCircle } from "lucide-react";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { useAuth } from "../hooks/use-auth";
import { buyRequestsApi } from "../api/buyRequestsApi";
import type { BuyRequestItem } from "../types/buyRequests";

export function MyBuyRequestsPage() {
  const { t, language } = useLanguage();
  const { state } = useAuth();
  const [posts, setPosts] = useState<BuyRequestItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    async function loadPosts() {
      setLoading(true);
      setError("");
      try {
        const mine = await buyRequestsApi.listBuyRequests({ mine: true });
        if (!active) return;
        setPosts(mine);
      } catch (err) {
        if (!active) return;
        setError(
          err instanceof Error ? err.message : "Failed to load your buy posts.",
        );
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadPosts();
    return () => {
      active = false;
    };
  }, []);

  if (state.status === "authenticated" && state.user.role !== "buyer") {
    return (
      <BuyerShell>
        <main className="mx-auto max-w-3xl px-4 py-8">
          <p className="rounded-md bg-destructive/10 p-4 text-sm text-destructive">
            {t("Only buyers can view created buy posts.")}
          </p>
        </main>
      </BuyerShell>
    );
  }

  return (
    <BuyerShell>
      <main className="mx-auto max-w-4xl space-y-6 px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
          >
            <ArrowLeft className="size-4" />
            {t("Back to marketplace")}
          </Link>
          <Link to="/buy-requests/new">
            <Button type="button">
              <PlusCircle className="size-4" />
              {t("Create wholesale buy request")}
            </Button>
          </Link>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold">{t("Buy posts")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t(
                "All wholesale buy requests you have published, with live fulfillment and farmer bids.",
              )}
            </p>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-md bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
          >
            {t(error)}
          </p>
        )}

        {loading ? (
          <div className="flex items-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {t("Loading…")}
          </div>
        ) : posts.length === 0 ? (
          <div className="space-y-3 rounded-lg border bg-card p-8 text-center shadow-sm">
            <p className="text-sm text-muted-foreground">
              {t("You have not published any wholesale buy posts yet.")}
            </p>
            <Link to="/buy-requests/new">
              <Button type="button">
                <PlusCircle className="size-4" />
                {t("Create wholesale buy request")}
              </Button>
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {posts.map((post) => {
              const cropTitle =
                language === "bn"
                  ? post.crop_name_bn || post.crop_name_en || ""
                  : post.crop_name_en || post.crop_name_bn || "";
              const catchmentTitle =
                language === "bn"
                  ? post.catchment_label_bn || post.catchment_label_en || ""
                  : post.catchment_label_en || post.catchment_label_bn || "";

              return (
                <article
                  key={post.request_id}
                  className="space-y-4 rounded-lg border bg-card p-5 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-lg font-bold">{cropTitle}</h2>
                        <span className="rounded-full bg-secondary px-2.5 py-0.5 text-xs font-semibold uppercase">
                          {t(post.status)}
                        </span>
                      </div>
                      {catchmentTitle && (
                        <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
                          <MapPin className="size-3.5 text-primary" />
                          {t("Catchment")}: {catchmentTitle}
                        </p>
                      )}
                    </div>

                    <Link to={`/buy-requests/${post.request_id}`}>
                      <Button type="button" variant="outline" size="sm">
                        {t("Request details")}
                      </Button>
                    </Link>
                  </div>

                  <dl className="grid gap-3 text-sm sm:grid-cols-4">
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {t("Total target")}
                      </dt>
                      <dd className="font-semibold">
                        {post.quantity_kg} {t("kg")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {t("Filled")}
                      </dt>
                      <dd className="font-semibold text-primary">
                        {post.filled_qty_kg} {t("kg")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {t("Remaining")}
                      </dt>
                      <dd className="font-semibold">
                        {post.remaining_qty_kg} {t("kg")}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-muted-foreground">
                        {t("Price range")}
                      </dt>
                      <dd className="font-semibold">
                        ৳{post.price_low} – ৳{post.price_high} / {t("kg")}
                      </dd>
                    </div>
                  </dl>
                </article>
              );
            })}
          </div>
        )}
      </main>
    </BuyerShell>
  );
}