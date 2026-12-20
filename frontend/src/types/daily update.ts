export type UpdateOfferItem = {
  buyer_code: string;
  buyer_name: string;
  crop_en: string;
  crop_bn: string;
  offered_price: number | null;
  asked_price: number | null;
  quantity_kg: number | null;
  sent_at: string;
};

export type UpdateMessageItem = {
  buyer_code: string;
  buyer_name: string;
  crop_en: string;
  crop_bn: string;
  count: number;
  last_at: string;
};

export type UpdateNotificationItem = {
  title: string | null;
  body: string | null;
  sent_at: string | null;
};

export type UpdateBidResultItem = {
  buyer_name: string;
  crop_en: string;
  crop_bn: string;
  price_per_kg: number;
  status: "accepted" | "rejected" | string;
};

export type UpdateCropCount = {
  crop_id: number;
  name_en: string;
  name_bn: string;
  count: number;
  mine: boolean;
};

export type UpdateMatchingPost = {
  request_id: string;
  buyer_name: string;
  crop_en: string;
  crop_bn: string;
  quantity_kg: number;
  price_low: number | null;
  price_high: number;
  needed_by: string;
};

export type DailyUpdate = {
  since: string;
  until: string;
  offers: UpdateOfferItem[];
  messages: UpdateMessageItem[];
  notifications: UpdateNotificationItem[];
  bid_results: UpdateBidResultItem[];
  posts_total: number;
  posts_by_crop: UpdateCropCount[];
  matching_posts: UpdateMatchingPost[];
  summary: string;
};
