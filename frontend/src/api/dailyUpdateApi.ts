import { api } from "./api";
import type { DailyUpdate } from "../types/dailyUpdate";

export const dailyUpdateApi = {
  get: (lang: "bn" | "en", signal?: AbortSignal) =>
    api
      .get<DailyUpdate>("/api/farmer/daily-update", { params: { lang }, signal })
      .then((r) => r.data),
};
