import { useState } from "react";
import { FlaskConical, Package, Sprout } from "lucide-react";
import { useLanguage } from "../language-context";
import {
  ApprovalButtons,
  CropCard,
  PostCrop,
  Status,
  Thread,
  type UpdateFn,
} from "../market-ui";
import { Button } from "../ui/button";
import {
  availableQty,
  displayId,
  ownsListing,
  personName,
  respondPurchase,
  respondSample,
  type Listing,
  type Person,
} from "../../lib/market";
import { DemoDeliveryStatus } from "./DemoDeliveryStatus";
import { OrderHeader } from "./OrderHeader";

interface FarmerViewProps {
  listings: Listing[];
  me: Person;
  update: UpdateFn;
  add: (l: Listing) => void;
}

export function FarmerView({ listings, me, update, add }: FarmerViewProps) {
  const { t } = useLanguage();
  const [tab, setTab] = useState("listings");
  const mine = listings.filter((l) => ownsListing(l, me.id));
  const offers = mine.flatMap((l) => l.offers.map((o) => ({ l, o })));
  const samples = mine.flatMap((l) => l.samples.map((s) => ({ l, s })));
  const pending =
    offers.filter(({ o }) => o.status === "pending").length +
    samples.filter(({ s }) => s.status === "pending").length;

  return (
    <div className="grid gap-8 lg:grid-cols-[20rem_minmax(0,1fr)]">
      <aside className="lg:border-r lg:pr-6">
        <PostCrop me={me} add={add} />
      </aside>
      <div className="min-w-0 space-y-5">
        <div className="flex flex-wrap gap-2">
          <Button
            variant={tab === "listings" ? "default" : "outline"}
            onClick={() => setTab("listings")}
          >
            <Sprout />
            {t("My harvests (")}
            {t(mine.length)}
            {t(")")}
          </Button>
          <Button
            variant={tab === "requests" ? "default" : "outline"}
            onClick={() => setTab("requests")}
          >
            <Package />
            {t("Incoming requests (")}
            {pending}
            {t(")")}
          </Button>
        </div>

        {tab === "listings" ? (
          <>
            <h2 className="font-display text-2xl font-semibold">
              {t("Your fields, on the market")}
            </h2>
            <div className="grid items-start gap-5 sm:grid-cols-2 xl:grid-cols-3">
              {mine.map((l) => (
                <CropCard key={l.id} listing={l}>
                  {l.offers.some((o) => o.status === "pending") && (
                    <Button
                      className="w-full"
                      variant="secondary"
                      onClick={() => setTab("requests")}
                    >
                      <Package />
                      {t("Review purchase offers")}
                    </Button>
                  )}
                  <Thread listing={l} me={me} update={update} />
                </CropCard>
              ))}
            </div>
            {mine.length === 0 && (
              <p className="text-muted-foreground">
                {t("Your harvests will appear here.")}
              </p>
            )}
          </>
        ) : (
          <>
            <h2 className="font-display text-2xl font-semibold">
              {t("Offers & sample requests")}
            </h2>
            {offers.length === 0 && samples.length === 0 && (
              <p className="py-6 text-muted-foreground">
                {t("No incoming requests yet.")}
              </p>
            )}
            {offers.map(({ l, o }) => (
              <article
                key={o.id}
                className="space-y-3 rounded-lg border bg-card p-4"
              >
                <OrderHeader listing={l} offer={o} />
                {o.status === "pending" && (
                  <>
                    <p className="text-xs text-muted-foreground">
                      {t("Available: ")}
                      {t(availableQty(l))} {t(l.unit)}
                    </p>
                    {o.qty > availableQty(l) && (
                      <p className="text-xs text-destructive">
                        {t("Not enough unreserved stock for this offer.")}
                      </p>
                    )}
                    <ApprovalButtons
                      disabled={o.qty > availableQty(l)}
                      acceptText="Accept & confirm deal"
                      onAccept={() =>
                        update(l.id, (x) => respondPurchase(x, o.id, me.id, true))
                      }
                      onReject={() =>
                        update(l.id, (x) => respondPurchase(x, o.id, me.id, false))
                      }
                    />
                  </>
                )}
                <DemoDeliveryStatus listing={l} offer={o} me={me} update={update} />
              </article>
            ))}
            {samples.map(({ l, s }) => (
              <article
                key={s.id}
                className="space-y-3 rounded-lg border bg-card p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-2 font-semibold">
                    <FlaskConical className="size-4 text-primary" />
                    {t(l.crop)}
                    {t("· Sample")}
                  </h3>
                  <Status good={s.status === "approved"}>
                    {t(
                      s.status === "pending"
                        ? "Awaiting your approval"
                        : s.status === "approved"
                          ? "Sample approved"
                          : "Sample declined",
                    )}
                  </Status>
                </div>
                <p className="text-sm">
                  {t(personName(s.buyerId))}
                  {t("(")}
                  {displayId(s.buyerId)}
                  {t(") · ")}
                  {t(s.qty)} {t(l.unit)}
                </p>
                <p className="text-sm text-muted-foreground">{t(s.note)}</p>
                {s.status === "pending" && (
                  <ApprovalButtons
                    acceptText="Approve sample"
                    onAccept={() =>
                      update(l.id, (x) => respondSample(x, s.id, me.id, true))
                    }
                    onReject={() =>
                      update(l.id, (x) => respondSample(x, s.id, me.id, false))
                    }
                  />
                )}
              </article>
            ))}
          </>
        )}
      </div>
    </div>
  );
}