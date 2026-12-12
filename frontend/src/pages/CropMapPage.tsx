import { useMemo, useState } from "react";
import { useMarket } from "../components/guard/market-context";
import { CropMapCanvas } from "../components/cropmap/CropMapCanvas";
import { CropMapControls } from "../components/cropmap/CropMapControl";
import { CropMapHeader } from "../components/cropmap/CropMapHeader";
import { CropMapSidebar } from "../components/cropmap/CropMapSidebar";
import { DistrictListingsSection } from "../components/cropmap/DistrictListingSection";
import {
  getCropMapGeography,
  getCropOptions,
  getMockYieldValue,
  type AnalysisMode,
  type CropId,
} from "../data/datas";
import {
  areaListings,
  bnNumber,
  quantityTotals,
} from "../lib/crop-analysis";
import { availableQty } from "../lib/market";
import seedlingIcon from "../assets/seedling-icon.png.asset.json";

function amountText(totals: Record<string, number>) {
  return (
    Object.entries(totals)
      .filter(([, value]) => value > 0)
      .map(
        ([unit, value]) =>
          `${bnNumber(value)} ${unit === "ton" ? "টন" : unit === "piece" ? "টি" : unit}`,
      )
      .join(" + ") || "০ টন"
  );
}

export function CropMapPage() {
  const { listings, role } = useMarket();  // role of the signed-in account
  const geography = useMemo(() => getCropMapGeography(), []);
  const crops = useMemo(() => getCropOptions(), []);

  const [crop, setCrop] = useState<CropId>("rice");
  const [mode, setMode] = useState<AnalysisMode>("history");
  const [districtId, setDistrictId] = useState("");
  const [localId, setLocalId] = useState("");
  const [unionId, setUnionId] = useState("");
  const [village, setVillage] = useState("");

  const district = geography.districts.find((d) => d.id === districtId);
  const local = geography.upazilas.find((u) => u.id === localId);
  const locals = geography.upazilas.filter((u) => u.district === districtId);
  const unions = geography.unions.filter((u) => u.upazila === local?.code);
  const union = unions.find((u) => u.id === unionId);
  const cropName = crops.find((c) => c.id === crop)?.bn ?? "ধান";

  const selectedListings = district
    ? areaListings(
        listings,
        crop,
        district.name,
        district.bn,
        local?.bn,
        union?.bn,
        village,
      ).filter((l) => availableQty(l) > 0)
    : [];

  const districtListings = district
    ? areaListings(listings, crop, district.name, district.bn)
    : [];

  const metrics = useMemo(
    () =>
      geography.districts.map((d) => {
        const posts = areaListings(listings, crop, d.name, d.bn);
        const totals = quantityTotals(posts, mode === "sales");
        return {
          ...d,
          value:
            mode === "history"
              ? getMockYieldValue(crop, d.name)
              : (totals["ton"] ?? 0),
          posts,
          totals,
        };
      }),
    [geography.districts, crop, mode, listings],
  );

  const max = Math.max(...metrics.map((m) => m.value));

  const localMetrics = locals.map((u) => {
    const totals = district
      ? quantityTotals(
          areaListings(listings, crop, district.name, district.bn, u.bn),
          mode === "sales",
        )
      : {};
    return {
      ...u,
      value:
        mode === "history"
          ? getMockYieldValue(crop, district?.name ?? "", u.code)
          : (totals["ton"] ?? 0),
    };
  });

  const localMax = Math.max(0, ...localMetrics.map((m) => m.value));
  const ranking = [...metrics].sort((a, b) => b.value - a.value).slice(0, 5);

  const total =
    mode === "history"
      ? null
      : quantityTotals(
          listings.filter((l) =>
            crops
              .find((c) => c.id === crop)
              ?.terms.some((term) => l.crop.toLowerCase().includes(term)),
          ),
          mode === "sales",
        );

  function chooseDistrict(id: string) {
    setDistrictId(id);
    setLocalId("");
    setUnionId("");
    setVillage("");
  }

  function changeLocal(id: string) {
    setLocalId(id);
    setUnionId("");
    setVillage("");
  }

  function changeUnion(id: string) {
    setUnionId(id);
    setVillage("");
  }

  return (
    <div lang="bn" className="crop-analysis min-h-screen bg-background">
      <CropMapHeader />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <CropMapControls
          crop={crop}
          setCrop={setCrop}
          mode={mode}
          setMode={setMode}
          totalSummary={amountText(total ?? {})}
          seedlingIconUrl={seedlingIcon.url}
          geography={geography}
        />

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
          <CropMapCanvas
            cropName={cropName}
            mode={mode}
            district={district}
            local={local}
            districtId={districtId}
            localId={localId}
            metrics={metrics}
            localMetrics={localMetrics}
            max={max}
            localMax={localMax}
            selectedListings={selectedListings}
            amountText={amountText}
            onResetArea={() => chooseDistrict("")}
            onResetDistrictToLocal={() => {
              setLocalId("");
              setUnionId("");
              setVillage("");
            }}
            onSelectDistrict={chooseDistrict}
            onSelectLocal={changeLocal}
          />

          <CropMapSidebar
            crop={crop}
            cropName={cropName}
            mode={mode}
            geography={geography}
            districtId={districtId}
            localId={localId}
            unionId={unionId}
            village={village}
            district={district}
            local={local}
            locals={locals}
            unions={unions}
            union={union}
            selectedListings={selectedListings}
            listings={listings}
            ranking={ranking}
            amountText={amountText}
            onChooseDistrict={chooseDistrict}
            onChangeLocal={changeLocal}
            onChangeUnion={changeUnion}
            onChangeVillage={setVillage}
          />
        </div>

        {district && (
          <DistrictListingsSection
            district={district}
            local={local}
            selectedListings={selectedListings}
            districtListings={districtListings}
            role={role}
          />
        )}
      </main>
    </div>
  );
}