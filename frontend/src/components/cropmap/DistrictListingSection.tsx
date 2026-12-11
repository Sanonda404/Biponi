import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import type { DistrictItem, UpazilaItem } from "../../data/datas";
import { bnNumber } from "../../lib/crop-analysis";
import { availableQty, personName, type Listing, type Role } from "../../lib/market";

interface DistrictListingsSectionProps {
  district: DistrictItem;
  local: UpazilaItem | undefined;
  selectedListings: Listing[];
  districtListings: Listing[];
  role: Role;
}

export function DistrictListingsSection({
  district,
  local,
  selectedListings,
  districtListings,
  role,
}: DistrictListingsSectionProps) {
  const { t } = useLanguage();

  return (
    <section className="mt-8 border-t pt-6">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xl font-bold">
          {t(district.bn)}
          {t("· কৃষকের বিক্রয় পোস্ট")}
        </h2>
        <span className="text-xs text-muted-foreground">
          {t(bnNumber(selectedListings.length))}
          {t("টি পোস্ট · একই বাজারের তথ্য")}
        </span>
      </div>

      {selectedListings.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">
          {t("নির্বাচিত এলাকায় এই ফসলের বিক্রয় পোস্ট নেই।")}
          {t(
            local && districtListings.length > 0
              ? " জেলা স্তরে পোস্ট আছে; সেগুলোর উপজেলা উল্লেখ করা হয়নি।"
              : "",
          )}
        </p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {selectedListings.map((l) => {
            const unitLabel =
              l.unit === "kg" ? "কেজি" : l.unit === "maund" ? "মণ" : l.unit;

            return (
              <article
                key={l.id}
                className="overflow-hidden rounded-lg border bg-card"
              >
                <img
                  src={l.image}
                  alt={t(l.crop)}
                  className="aspect-16/8 w-full object-cover"
                />
                <div className="space-y-3 p-4">
                  <h3 className="font-semibold">{t(l.crop)}</h3>
                  <p className="text-xs text-muted-foreground">
                    {t(personName(l.farmerId))}
                    {t("· ")}
                    {t(district.bn)}
                  </p>
                  <p className="flex flex-wrap justify-between gap-2 text-sm">
                    <b className="text-primary">
                      {t("৳")}
                      {t(bnNumber(l.price))}
                      {t("/ ")}
                      {t(unitLabel)}
                    </b>
                    <span>
                      {t(bnNumber(availableQty(l)))} {t(unitLabel)}
                      {t("উপলব্ধ")}
                    </span>
                  </p>
                  <Button asChild className="w-full">
                    <Link to={`/?listing=${l.id}`}>
                      {t(
                        role === "buyer"
                          ? "পোস্ট দেখুন ও প্রস্তাব দিন"
                          : "বাজারে পোস্ট দেখুন",
                      )}
                      <ArrowUpRight />
                    </Link>
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}