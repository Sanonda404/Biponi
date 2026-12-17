import { api } from "./api";
import type {
  DistrictAgentInfo,
  FarmerMessageCreatePayload,
  FarmerMessageItem,
} from "../types/districtAgent";

export const farmerHelpApi = {
  /** GET /api/district-agents/my-district */
  async getMyDistrictAgent(signal?: AbortSignal): Promise<DistrictAgentInfo | null> {
    const res = await api.get<DistrictAgentInfo | null>(
      "/api/district-agents/my-district",
      { signal },
    );
    return res.data ?? null;
  },

  /** GET /api/district-agents/messages/mine */
  async getMyMessages(signal?: AbortSignal): Promise<FarmerMessageItem[]> {
    const res = await api.get<FarmerMessageItem[]>(
      "/api/district-agents/messages/mine",
      { signal },
    );
    return res.data;
  },

  /** POST /api/district-agents/messages */
  async sendMessage(
    payload: FarmerMessageCreatePayload,
  ): Promise<FarmerMessageItem> {
    const res = await api.post<FarmerMessageItem>(
      "/api/district-agents/messages",
      {
        subject: payload.subject?.trim() ? payload.subject.trim() : null,
        message_text: payload.message_text.trim(),
      },
    );
    return res.data;
  },
};