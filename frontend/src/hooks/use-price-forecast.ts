import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { forecastSchema, selectForecast } from '../lib/price-forcast';

export type PriceForecast = z.infer<typeof forecastSchema>;

export function usePriceForecastData() {
  const [data, setData] = useState<PriceForecast[] | null>(null);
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
        const response = await fetch("/data/price_forecasts.json", {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error("Price forecasts are unavailable.");
        }

        const forecasts = z.array(forecastSchema).parse(await response.json());
        setData(forecasts);
      } catch (cause) {
        if (!controller.signal.aborted) {
          setError(
            cause instanceof Error
              ? cause
              : new Error("Price forecasts are unavailable."),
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

// Retains the previous helper's return shape, now backed by a normal React hook.
export function usePriceForecast(crop?: string, market?: string) {
  const { data, loading, error, refetch } = usePriceForecastData();
  const forecasts = data ?? [];
  const row = selectForecast(forecasts, crop, market);

  return {
    row,
    crops: [...new Set(forecasts.map((forecast) => forecast.crop))],
    markets: forecasts
      .filter((forecast) => forecast.crop === row?.crop)
      .map((forecast) => forecast.market),
    loading,
    error,
    refetch,
  };
}
