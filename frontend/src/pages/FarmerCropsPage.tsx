import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Loader2, Plus, Sprout, Trash2 } from "lucide-react";
import { BuyerShell } from "../components/buyer/BuyerShell";
import { Button } from "../components/ui/button";
import { useLanguage } from "../components/language-context";
import { buyRequestsApi } from "../api/buyRequestsApi";
import type { CatalogCrop, FarmerCrop } from "../types/buyRequests";

function cropLabel(
  lang: string,
  en?: string | null,
  bn?: string | null,
  fallbackId?: number,
): string {
  if (lang === "bn") return bn || en || (fallbackId ? `Crop #${fallbackId}` : "");
  return en || bn || (fallbackId ? `Crop #${fallbackId}` : "");
}

export function FarmerCropsPage() {
  const { t, language } = useLanguage();
  const [catalog, setCatalog] = useState<CatalogCrop[]>([]);
  const [myCrops, setMyCrops] = useState<FarmerCrop[]>([]);
  const [selectedCropId, setSelectedCropId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [error, setError] = useState("");

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const [allCrops, registered] = await Promise.all([
        buyRequestsApi.listCatalogCrops(),
        buyRequestsApi.listMyCrops(),
      ]);
      setCatalog(allCrops);
      setMyCrops(registered);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load crop list.",
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadData();
  }, []);

  const ownedIds = new Set(myCrops.map((c) => c.crop_id));
  const availableCrops = catalog.filter((c) => !ownedIds.has(c.crop_id));

  async function handleAdd(e: FormEvent) {
    e.preventDefault();
    if (!selectedCropId || submitting) return;
    setSubmitting(true);
    setError("");
    try {
      const created = await buyRequestsApi.addMyCrop(Number(selectedCropId));
      setMyCrops((prev) =>
        prev.some((item) => item.crop_id === created.crop_id)
          ? prev
          : [created, ...prev],
      );
      setSelectedCropId("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add crop.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRemove(cropId: number) {
    if (removingId !== null) return;
    setRemovingId(cropId);
    setError("");
    try {
      await buyRequestsApi.removeMyCrop(cropId);
      setMyCrops((prev) => prev.filter((item) => item.crop_id !== cropId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove crop.");
    } finally {
      setRemovingId(null);
    }
  }

  return (
    <BuyerShell>
      <main className="mx-auto max-w-3xl space-y-6 px-4 py-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            to="/farmer-dashboard"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline"
          >
            <ArrowLeft className="size-4" />
            {t("Back to dashboard")}
          </Link>
          <Link
            to="/buy-requests/eligible"
            className="text-sm font-semibold text-primary hover:underline"
          >
            {t("Eligible wholesale requests")} →
          </Link>
        </div>

        <section className="space-y-4 rounded-lg border bg-card p-6 shadow-sm">
          <div>
            <h1 className="font-display text-2xl font-bold">
              {t("What I Produce")}
            </h1>
            <p className="mt-1 text-sm text-muted-foreground">
              {t(
                "Select the products you produce (crops, fish, meat or eggs) so matching wholesale requests appear for you.",
              )}
            </p>
          </div>

          <form onSubmit={handleAdd} className="flex flex-col gap-3 sm:flex-row">
            <select
              value={selectedCropId}
              onChange={(e) => setSelectedCropId(e.target.value)}
              disabled={loading || submitting || availableCrops.length === 0}
              className="flex-1 rounded-md border bg-background px-3 py-2 text-sm"
            >
              <option value="">{t("নির্বাচন করুন")}</option>
              {availableCrops.map((crop) => (
                <option key={crop.crop_id} value={String(crop.crop_id)}>
                  {cropLabel(language, crop.name_en, crop.name_bn, crop.crop_id)}
                </option>
              ))}
            </select>

            <Button
              type="submit"
              disabled={!selectedCropId || submitting || loading}
            >
              {submitting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Plus className="size-4" />
              )}
              {t("Add crop to my farm")}
            </Button>
          </form>

          {error && (
            <p
              role="alert"
              className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              {t(error)}
            </p>
          )}

          {loading ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t("Loading…")}
            </div>
          ) : myCrops.length === 0 ? (
            <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
              {t("No crops added yet.")}
            </p>
          ) : (
            <ul className="divide-y rounded-md border">
              {myCrops.map((item) => (
                <li
                  key={item.crop_id}
                  className="flex items-center justify-between gap-3 px-4 py-3"
                >
                  <span className="flex items-center gap-2.5 text-sm font-medium">
                    <Sprout className="size-4 text-primary" />
                    {cropLabel(
                      language,
                      item.crop_name_en,
                      item.crop_name_bn,
                      item.crop_id,
                    )}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={removingId === item.crop_id}
                    onClick={() => void handleRemove(item.crop_id)}
                    aria-label={t("Remove crop")}
                  >
                    {removingId === item.crop_id ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Trash2 className="size-4 text-destructive" />
                    )}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </BuyerShell>
  );
}