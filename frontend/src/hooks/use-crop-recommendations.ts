import { useCallback, useEffect, useState } from "react";
import type { CropInfo } from "../lib/best-crops";

export type Upazila = {
  name_en: string;
  name_bn: string;
  district: string;
  lat: number;
  lon: number;
};

export type CropRecommendations = {
  districts: Record<
    string,
    { yield_factor: number; crops: Record<string, CropInfo> }
  >;
  upazilas: Upazila[];
};

export function useCropRecommendations() {
  const [data, setData] = useState<CropRecommendations | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [requestId, setRequestId] = useState(0);

  const refetch = useCallback(() => {
    setRequestId((current) => current + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setLoading(true);
      setError(null);

      try {
        const [districtResponse, upazilaResponse] = await Promise.all([
          fetch("/data/district_yields.json", { signal: controller.signal }),
          fetch("/data/upazilas.json", { signal: controller.signal }),
        ]);

        if (!districtResponse.ok || !upazilaResponse.ok) {
          throw new Error("Crop data unavailable");
        }

        const yieldData = (await districtResponse.json()) as {
          districts: CropRecommendations["districts"];
        };
        const upazilas = (await upazilaResponse.json()) as Upazila[];

        setData({ districts: yieldData.districts, upazilas });
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(
            cause instanceof Error ? cause : new Error("Crop data unavailable"),
          );
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [requestId]);

  return { data, loading, error, refetch };
}
