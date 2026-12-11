import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import {
  getMockYieldValue,
  type CropMapGeographyData,
  type DistrictItem,
  type UnionItem,
  type UpazilaItem,
} from "../../data/datas";
import {
  areaListings,
  bnNumber,
  quantityTotals,
  type AnalysisMode,
  type CropId,
} from "../../lib/crop-analysis";
import type { Listing } from "../../lib/market";

interface RankedDistrict extends DistrictItem {
  value: number;
}

interface CropMapSidebarProps {
  crop: CropId;
  cropName: string;
  mode: AnalysisMode;
  geography: CropMapGeographyData;
  districtId: string;
  localId: string;
  unionId: string;
  village: string;
  district: DistrictItem | undefined;
  local: UpazilaItem | undefined;
  locals: UpazilaItem[];
  unions: UnionItem[];
  union: UnionItem | undefined;
  selectedListings: Listing[];
  listings: Listing[];
  ranking: RankedDistrict[];
  amountText: (totals: Record<string, number>) => string;
  onChooseDistrict: (id: string) => void;
  onChangeLocal: (id: string) => void;
  onChangeUnion: (id: string) => void;
  onChangeVillage: (value: string) => void;
}

export function CropMapSidebar({
  crop,
  cropName,
  mode,
  geography,
  districtId,
  localId,
  unionId,
  village,
  district,
  local,
  locals,
  unions,
  union,
  selectedListings,
  listings,
  ranking,
  amountText,
  onChooseDistrict,
  onChangeLocal,
  onChangeUnion,
  onChangeVillage,
}: CropMapSidebarProps) {
  const { t } = useLanguage();

  const areaLabel = district
    ? [district.bn, local?.bn, union?.bn, village].filter(Boolean).join(" / ")
    : "সারা বাংলাদেশ";

  const confirmedTotals = district
    ? quantityTotals(
        areaListings(
          listings,
          crop,
          district.name,
          district.bn,
          local?.bn,
          union?.bn,
          village,
        ),
        true,
      )
    : {};

  return (
    <aside className="min-w-0 space-y-6 lg:border-l lg:pl-6">
      <div className="space-y-3">
        <h2 className="text-lg font-semibold">{t("এলাকা নির্বাচন")}</h2>

        <label className="block text-xs">
          {t("জেলা")}
          <select
            aria-label={t("জেলা নির্বাচন")}
            className="map-select mt-1"
            value={districtId}
            onChange={(e) => onChooseDistrict(e.target.value)}
          >
            <option value="">{t("সারা বাংলাদেশ")}</option>
            {[...geography.districts]
              .sort((a, b) => a.bn.localeCompare(b.bn, "bn"))
              .map((d) => (
                <option key={d.id} value={d.id}>
                  {t(d.bn)}
                </option>
              ))}
          </select>
        </label>

        <label className="block text-xs">
          {t("উপজেলা / থানা")}
          <select
            aria-label={t("উপজেলা নির্বাচন")}
            disabled={!district}
            className="map-select mt-1"
            value={localId}
            onChange={(e) => onChangeLocal(e.target.value)}
          >
            <option value="">{t("পুরো জেলা")}</option>
            {locals.map((u) => (
              <option key={u.id} value={u.id}>
                {t(u.bn)}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs">
          {t("ইউনিয়ন")}
          <select
            aria-label={t("ইউনিয়ন নির্বাচন")}
            disabled={!local}
            className="map-select mt-1"
            value={unionId}
            onChange={(e) => onChangeUnion(e.target.value)}
          >
            <option value="">{t("সব ইউনিয়ন")}</option>
            {unions.map((u) => (
              <option key={u.id} value={u.id}>
                {t(u.bn)}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs">
          {t("গ্রাম")}
          <input
            aria-label={t("গ্রাম অনুসন্ধান")}
            disabled={!local}
            className="map-select mt-1"
            value={village}
            onChange={(e) => onChangeVillage(e.target.value)}
            placeholder={t("গ্রামের নাম")}
          />
        </label>

        {local && (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t(
              "ইউনিয়ন ও গ্রামের নির্ভরযোগ্য সীমানা নেই; নাম অনুযায়ী পোস্ট ছাঁকা হয়। পুরোনো পোস্টে উপজেলা/গ্রাম লেখা না থাকলে শুধু জেলা স্তরে দেখা যায়।",
            )}
          </p>
        )}
      </div>

      <div className="border-y py-5">
        <p className="text-sm text-muted-foreground">{t(areaLabel)}</p>
        <h2 className="mt-2 text-2xl font-bold">{t(cropName)}</h2>

        {district ? (
          <>
            <p className="mt-4 text-xs text-muted-foreground">
              {t("বর্তমানে উপলব্ধ")}
            </p>
            <p
              className="mt-1 text-2xl font-semibold text-primary"
              data-testid="available-total"
            >
              {t(amountText(quantityTotals(selectedListings)))}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              {t(bnNumber(selectedListings.length))}
              {t("টি বিক্রয় পোস্ট")}
            </p>
            <div className="mt-4 grid grid-cols-2 gap-4 border-t pt-4">
              <div>
                <p className="text-xs text-muted-foreground">
                  {t("২০২৫ ফলন · নমুনা")}
                </p>
                <p className="mt-1 font-semibold">
                  {t(
                    unionId || village
                      ? "তথ্য নেই"
                      : `${bnNumber(getMockYieldValue(crop, district.name, local?.code))} টন/হেক্টর`,
                  )}
                </p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">
                  {t("নিশ্চিত লেনদেন · ডেমো")}
                </p>
                <p className="mt-1 font-semibold">
                  {t(amountText(confirmedTotals))}
                </p>
              </div>
            </div>
          </>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            {t("জেলা অনুযায়ী ফলন ও প্রাপ্যতা")}
          </p>
        )}
      </div>

      <div>
        <h3 className="mb-3 text-sm font-semibold">
          {t(mode === "history" ? "নমুনা ফলনে এগিয়ে" : "টন হিসেবে এগিয়ে")}
        </h3>
        {ranking
          .filter((d) => d.value > 0)
          .map((d, i) => (
            <Button
              key={d.id}
              variant="ghost"
              className="mb-1 h-auto w-full justify-between px-0 py-2 text-sm"
              onClick={() => onChooseDistrict(d.id)}
            >
              <span className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  {t(bnNumber(i + 1))}
                </span>
                {t(d.bn)}
              </span>
              <span>
                {t(bnNumber(d.value))}{" "}
                <span className="text-xs text-muted-foreground">
                  {t(mode === "history" ? "টন/হে." : "টন")}
                </span>
              </span>
            </Button>
          ))}
        {ranking.every((d) => d.value === 0) && (
          <p className="text-sm text-muted-foreground">
            {t("এই ফসলের টন হিসেবে তথ্য নেই।")}
          </p>
        )}
      </div>

      <div className="border-l-2 border-accent pl-3 text-xs leading-relaxed text-muted-foreground">
        <h3 className="mb-2 font-semibold text-foreground">
          {t("কৃষকের সিদ্ধান্ত")}
        </h3>
        {t(
          "বিক্রির পরিমাণ জমির উৎপাদনশীলতা বা মাটির উপযোগিতা প্রমাণ করে না। বাস্তব ফলনের জন্য জমির আয়তন ও সম্পূর্ণ ফসলের হিসাব দরকার। ফসল বাছার আগে মাটি পরীক্ষা ও স্থানীয় কৃষি কর্মকর্তার পরামর্শ নিন।",
        )}
      </div>
    </aside>
  );
}