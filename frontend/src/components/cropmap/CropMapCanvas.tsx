import { useState } from "react";
import { ChevronRight, Minus, Plus, RotateCcw } from "lucide-react";
import { TransformComponent, TransformWrapper } from "react-zoom-pan-pinch";
import { useLanguage } from "../language-context";
import { SatelliteMap } from "../satellite-map";
import { Button } from "../ui/button";
import { getMapHeatLevel, type DistrictItem, type UpazilaItem } from "../../data/datas";
import { bnNumber, type AnalysisMode } from "../../lib/crop-analysis";
import type { Listing } from "../../lib/market";

interface DistrictMetric extends DistrictItem {
  value: number;
  posts: Listing[];
  totals: Record<string, number>;
}

interface LocalMetric extends UpazilaItem {
  value: number;
}

interface CropMapCanvasProps {
  cropName: string;
  mode: AnalysisMode;
  district: DistrictItem | undefined;
  local: UpazilaItem | undefined;
  districtId: string;
  localId: string;
  metrics: DistrictMetric[];
  localMetrics: LocalMetric[];
  max: number;
  localMax: number;
  selectedListings: Listing[];
  amountText: (totals: Record<string, number>) => string;
  onResetArea: () => void;
  onResetDistrictToLocal: () => void;
  onSelectDistrict: (id: string) => void;
  onSelectLocal: (id: string) => void;
}

const legendLabels = [
  "তথ্য নেই / শূন্য",
  "অতি কম",
  "কম",
  "মাঝারি",
  "বেশি",
  "সর্বাধিক",
];

export function CropMapCanvas({
  cropName,
  mode,
  district,
  local,
  districtId,
  localId,
  metrics,
  localMetrics,
  max,
  localMax,
  selectedListings,
  amountText,
  onResetArea,
  onResetDistrictToLocal,
  onSelectDistrict,
  onSelectLocal,
}: CropMapCanvasProps) {
  const { t } = useLanguage();
  const [hover, setHover] = useState("");
  const [view, setView] = useState<"map" | "satellite">("map");
  const [satHeat, setSatHeat] = useState(true);

  const areaPoints = district
    ? localMetrics.map((u) => ({
        id: u.id,
        label: u.bn,
        center: u.center,
        heat: getMapHeatLevel(u.value, localMax),
        tip: t(u.bn),
      }))
    : metrics.map((d) => ({
        id: d.id,
        label: d.bn,
        center: d.center,
        heat: getMapHeatLevel(d.value, max),
        tip: t(d.bn),
      }));

  const areaNames = local
    ? [
        ...new Set(
          selectedListings
            .map((l) => l.village ?? l.union ?? "")
            .filter(Boolean),
        ),
      ].slice(0, 6)
    : [];

  return (
    <section className="min-w-0">
      <TransformWrapper
        minScale={1}
        maxScale={32}
        limitToBounds
        centerOnInit
        wheel={{ step: 0.12 }}
        doubleClick={{ mode: "zoomIn", step: 0.7 }}
        pinch={{ step: 6 }}
      >
        {({ zoomIn, zoomOut, resetTransform, zoomToElement }) => (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  onResetArea();
                  resetTransform();
                }}
              >
                {t("বাংলাদেশ")}
              </Button>
              {district && (
                <>
                  <ChevronRight className="size-4" />
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      onResetDistrictToLocal();
                      zoomToElement(`district-${district.id}`, 3);
                    }}
                  >
                    {t(district.bn)}
                  </Button>
                </>
              )}
              {local && (
                <>
                  <ChevronRight className="size-4" />
                  <span>{t(local.bn)}</span>
                </>
              )}
            </div>

            <div className="map-surface relative overflow-hidden rounded-lg border bg-map-water">
              <div className="absolute left-3 top-3 z-1000 max-w-[65%] rounded bg-card/95 px-3 py-2 text-xs">
                <b>{t(cropName)}</b>
                <p className="mt-1 text-muted-foreground">
                  {t(
                    mode === "history"
                      ? "২০২৫ · নমুনা ফলন"
                      : mode === "sales"
                        ? "এই ডেমোর নিশ্চিত লেনদেন"
                        : "বর্তমান পোস্টের অবশিষ্ট পরিমাণ",
                  )}
                </p>
              </div>

              <div className="absolute bottom-3 right-3 z-1000 flex gap-1 rounded bg-card/95 p-1">
                {(
                  [
                    ["map", "২ডি মানচিত্র"],
                    ["satellite", "স্যাটেলাইট"],
                  ] as const
                ).map(([v, label]) => (
                  <Button
                    key={v}
                    size="sm"
                    variant={view === v ? "default" : "ghost"}
                    aria-pressed={view === v}
                    onClick={() => setView(v)}
                  >
                    {t(label)}
                  </Button>
                ))}
                {view === "satellite" && (
                  <Button
                    size="sm"
                    variant={satHeat ? "secondary" : "ghost"}
                    aria-pressed={satHeat}
                    onClick={() => setSatHeat((v) => !v)}
                  >
                    {t("হিট স্তর")}
                  </Button>
                )}
              </div>

              {view === "satellite" ? (
                <SatelliteMap
                  showHeat={satHeat}
                  focus={local?.center ?? district?.center}
                  onSelect={(id) =>
                    district ? onSelectLocal(id) : onSelectDistrict(id)
                  }
                  points={areaPoints}
                />
              ) : (
                <>
                  <div className="absolute right-3 top-3 z-10 flex flex-col gap-1">
                    {[
                      {
                        icon: Plus,
                        label: "বড় করুন",
                        action: () => zoomIn(),
                      },
                      {
                        icon: Minus,
                        label: "ছোট করুন",
                        action: () => zoomOut(),
                      },
                      {
                        icon: RotateCcw,
                        label: "পুরো বাংলাদেশ",
                        action: () => {
                          onResetArea();
                          resetTransform();
                        },
                      },
                    ].map(({ icon: Icon, label, action }) => (
                      <Button
                        key={label}
                        size="icon"
                        variant="outline"
                        className="bg-card"
                        aria-label={t(label)}
                        title={t(label)}
                        onClick={action}
                      >
                        <Icon />
                      </Button>
                    ))}
                  </div>

                  <TransformComponent
                    wrapperClass="map-viewport"
                    contentClass="map-content"
                  >
                    <svg
                      viewBox="-15 -10 740 1000"
                      className="map-svg"
                      aria-label={t(
                        "বাংলাদেশের জেলা ও উপজেলার ফসল মানচিত্র",
                      )}
                    >
                      {metrics.map((d) => (
                        <path
                          id={`district-${d.id}`}
                          key={d.id}
                          d={d.path}
                          className={`map-region heat-${getMapHeatLevel(d.value, max)} ${districtId && districtId !== d.id ? "map-dimmed" : ""} ${districtId === d.id ? "map-selected" : ""}`}
                          role="button"
                          tabIndex={0}
                          aria-label={t(`${d.bn} জেলা`)}
                          onMouseEnter={() =>
                            setHover(
                              `${d.bn} · ${mode === "history" ? `${bnNumber(d.value)} টন/হেক্টর (নমুনা)` : amountText(d.totals)}`,
                            )
                          }
                          onMouseLeave={() => setHover("")}
                          onClick={() => {
                            onSelectDistrict(d.id);
                            zoomToElement(`district-${d.id}`, 3);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onSelectDistrict(d.id);
                              zoomToElement(`district-${d.id}`, 3);
                            }
                          }}
                        >
                          <title>
                            {`${t(d.bn)}: ${t(bnNumber(d.value))} ${t(mode === "history" ? "টন/হেক্টর — নমুনা" : "টন")}`}
                          </title>
                        </path>
                      ))}

                      {district &&
                        localMetrics.map((u) => (
                          <path
                            id={`local-${u.id}`}
                            key={u.id}
                            d={u.path}
                            className={`map-region map-local heat-${getMapHeatLevel(u.value, localMax)} ${localId === u.id ? "map-selected" : ""}`}
                            role="button"
                            tabIndex={0}
                            aria-label={t(`${u.bn} উপজেলা`)}
                            onClick={() => {
                              onSelectLocal(u.id);
                              zoomToElement(`local-${u.id}`, 10);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                onSelectLocal(u.id);
                                zoomToElement(`local-${u.id}`, 10);
                              }
                            }}
                          >
                            <title>
                              {`${t(u.bn)} · ${t(bnNumber(u.value))} ${t(mode === "history" ? "টন/হেক্টর — নমুনা" : "টন")}`}
                            </title>
                          </path>
                        ))}

                      {(district ? localMetrics : metrics).map((d) => (
                        <text
                          key={d.id}
                          x={d.center[0]}
                          y={d.center[1]}
                          textAnchor="middle"
                          className={
                            district ? "map-label map-label-local" : "map-label"
                          }
                        >
                          {t(d.bn)}
                        </text>
                      ))}

                      {local && (
                        <g aria-label={t("পৌরসভা ও গ্রাম")}>
                          <g
                            className="map-pin map-pin-town"
                            transform={`translate(${local.center[0] ?? 0} ${local.center[1] ?? 0})`}
                          >
                            <circle r="1.6" />
                            <text y="-2.2" textAnchor="middle">
                              {t("পৌরসভা / বাজার")}
                            </text>
                          </g>
                          {areaNames.map((n, i) => {
                            const angle =
                              (i / Math.max(1, areaNames.length)) * Math.PI * 2;
                            const cx = (local.center[0] ?? 0) + Math.cos(angle) * 4.5;
                            const cy = (local.center[1] ?? 0) + Math.sin(angle) * 4.5;
                            return (
                              <g
                                key={n}
                                className="map-pin map-pin-village"
                                transform={`translate(${cx} ${cy})`}
                              >
                                <circle r="1" />
                                <text y="-1.5" textAnchor="middle">
                                  {t(n)}
                                </text>
                              </g>
                            );
                          })}
                        </g>
                      )}

                      <text
                        x="280"
                        y="915"
                        className="map-sea-label"
                        textAnchor="middle"
                      >
                        {t("বঙ্গোপসাগর")}
                      </text>
                    </svg>
                  </TransformComponent>
                </>
              )}

              {hover && (
                <p
                  className="pointer-events-none absolute bottom-3 left-3 right-3 rounded bg-card/95 p-2 text-center text-xs"
                  role="status"
                >
                  {t(hover)}
                </p>
              )}
            </div>
          </>
        )}
      </TransformWrapper>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
        {legendLabels.map((label, i) => (
          <span key={label} className="flex items-center gap-1.5">
            <i className={`heat-swatch heat-${i}`} />
            {t(label)}
          </span>
        ))}
      </div>

      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        {t(
          mode === "history"
            ? "রং: নমুনা টন/হেক্টর; জেলা ও উপজেলা স্তরের তুলনা আলাদা।"
            : "রং: অবশিষ্ট বা নিশ্চিত টন; টুকরা হিসেবে বিক্রি হওয়া ফসল আলাদা দেখানো হয়। সাদা মানে পোস্ট/তথ্য নেই, জমিতে ফসল নেই এমন নয়।",
        )}
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        {t(
          "সীমানা: geoBoundaries / BBS / OCHA, ২০২০ · CC BY 4.0; নাম: Bangladesh Geocode (MIT)। কিছু পৌর/শহর এলাকা উপজেলা সীমানার অন্তর্ভুক্ত।",
        )}
      </p>
    </section>
  );
}