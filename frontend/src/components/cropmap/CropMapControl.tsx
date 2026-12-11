import { Sprout, Wheat } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import {
  bnNumber,
  type AnalysisMode,
  type CropId,
} from "../../lib/crop-analysis";
import { getCropOptions, type CropMapGeographyData } from "../../data/datas";

interface CropMapControlsProps {
  crop: CropId;
  setCrop: (crop: CropId) => void;
  mode: AnalysisMode;
  setMode: (mode: AnalysisMode) => void;
  totalSummary: string;
  seedlingIconUrl: string;
  geography: CropMapGeographyData;
}

const analysisModes = [
  ["history", "২০২৫ · নমুনা ফলন"],
  ["available", "বর্তমান প্রাপ্যতা"],
  ["sales", "নিশ্চিত লেনদেন"],
] as const;

export function CropMapControls({
  crop,
  setCrop,
  mode,
  setMode,
  totalSummary,
  seedlingIconUrl,
  geography,
}: CropMapControlsProps) {
  const { t } = useLanguage();
  const crops = getCropOptions();

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="mb-2 flex items-center gap-2 text-sm text-primary">
            {t("কৃষি বিশ্লেষণ / বাংলাদেশ")}
          </p>
          <h1 className="flex items-center gap-3 text-3xl font-bold sm:text-4xl">
            <img
              src={seedlingIconUrl}
              alt=""
              className="size-12 shrink-0 object-contain sm:size-14"
            />
            {t("ফসল মানচিত্র")}
          </h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {t(`${bnNumber(geography.districts.length)} জেলা · ফসলের প্রাপ্যতা ও উৎপাদনশীলতা`)}
          </p>
        </div>
        <span className="rounded border border-accent bg-accent/40 px-3 py-2 text-xs text-accent-foreground">
          {t("নমুনা তথ্য · বাস্তব কৃষি পরিসংখ্যান নয়")}
        </span>
      </div>

      <div className="mb-5 flex flex-wrap gap-2" aria-label={t("ফসল নির্বাচন")}>
        {crops.map((c) => (
          <Button
            key={c.id}
            size="sm"
            variant={crop === c.id ? "default" : "outline"}
            aria-pressed={crop === c.id}
            onClick={() => setCrop(c.id)}
          >
            {c.id === "rice" || c.id === "wheat" ? <Wheat /> : <Sprout />}
            {t(c.bn)}
          </Button>
        ))}
      </div>

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-y py-3">
        <div className="flex flex-wrap gap-2">
          {analysisModes.map(([value, label]) => (
            <Button
              key={value}
              size="sm"
              variant={mode === value ? "secondary" : "ghost"}
              aria-pressed={mode === value}
              onClick={() => setMode(value)}
            >
              {t(label)}
            </Button>
          ))}
        </div>
        <p className="text-sm font-medium">
          {t(
            mode === "history"
              ? "একক: টন / হেক্টর"
              : `সারা দেশ: ${totalSummary}`,
          )}
        </p>
      </div>
    </>
  );
}