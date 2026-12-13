import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  FlaskConical,
  Package,
  Search,
  ShoppingBasket,
  Sprout,
  Users,
  Wheat,
} from "lucide-react";
import { useLanguage } from "../language-context";
import {
  CropCard,
  Status,
  Thread,
  field,
  type UpdateFn,
} from "../market-ui";
import { Button } from "../ui/button";
import {
  ownsOffer,
  personName,
  type Listing,
  type Person,
} from "../../lib/market";
import { DemoDeliveryStatus } from "./DemoDeliveryStatus";
import { OrderHeader } from "./OrderHeader";
import { PurchaseForm } from "./PurchaseForm";

interface BuyerViewProps {
  listings: Listing[];
  me: Person;
  update: UpdateFn;
}

export function BuyerView({ listings, me, update }: BuyerViewProps) {
  const { t } = useLanguage();
  const [searchParams] = useSearchParams();
  const selectedListing = searchParams.get("listing") ?? undefined;
  const [tab, setTab] = useState("market");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All harvests");
  const [visible, setVisible] = useState(24);

  const orders = listings.flatMap((l) =>
    l.offers.filter((o) => ownsOffer(o, me.id)).map((o) => ({ l, o })),
  );
  const samples = listings.flatMap((l) =>
    l.samples.filter((s) => s.buyerId === me.id).map((s) => ({ l, s })),
  );
  const shown = listings.filter(
    (l) =>
      (!selectedListing || l.id === selectedListing) &&
      (category === "All harvests" ||
        (category === "Group lots"
          ? l.members.length > 0
          : l.category === category)) &&
      `${l.crop} ${l.location} ${personName(l.farmerId)} ${t(l.crop)} ${t(l.location)} ${t(personName(l.farmerId))}`
        .toLowerCase()
        .includes(query.toLowerCase()),
  );

  return (
    <div className="space-y-6">
      {selectedListing && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
          <span className="text-sm text-primary">
            {t("ফসল মানচিত্র থেকে নির্বাচিত পোস্ট")}
          </span>
          <Button variant="outline" size="sm" asChild>
            <Link to="/">{t("সব পোস্ট দেখুন")}</Link>
          </Button>
        </div>
      )}

      <div className="grid grid-cols-3 gap-3 border-b pb-5">
        {[
          { icon: Sprout, value: listings.length, label: "Fresh listings" },
          {
            icon: Users,
            value: listings.filter((l) => l.members.length > 0).length,
            label: "Group harvests",
          },
          { icon: Package, value: orders.length, label: "Your orders" },
        ].map(({ icon: Icon, value, label }) => (
          <div key={label} className="flex items-center gap-3">
            <Icon className="hidden size-7 text-primary sm:block" />
            <div>
              <p className="text-xl font-semibold">{t(value)}</p>
              <p className="text-xs text-muted-foreground">{t(label)}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button
            variant={tab === "market" ? "default" : "outline"}
            onClick={() => setTab("market")}
          >
            <ShoppingBasket />
            {t("Marketplace")}
          </Button>
          <Button
            variant={tab === "orders" ? "default" : "outline"}
            onClick={() => setTab("orders")}
          >
            <Package />
            {t("My requests (")}
            {t(orders.length + samples.length)}
            {t(")")}
          </Button>
        </div>

        {tab === "market" && (
          <label className="relative w-full sm:w-72">
            <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
            <input
              aria-label={t("Search crops or districts")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("Search crops or districts…")}
              className={`${field} pl-9`}
            />
          </label>
        )}
      </div>

      {tab === "market" ? (
        <>
          <div className="flex flex-wrap gap-2">
            {["All harvests", "Vegetable", "Fruit", "Grain", "Group lots"].map(
              (c) => (
                <Button
                  key={c}
                  size="sm"
                  variant={category === c ? "secondary" : "ghost"}
                  onClick={() => setCategory(c)}
                >
                  {c === "Group lots" && <Users />}
                  {c === "Grain" && <Wheat />}
                  {t(c)}
                </Button>
              ),
            )}
          </div>

          <div className="flex items-end justify-between gap-2">
            <h2 className="font-display text-2xl font-semibold">
              {t(
                category === "Group lots"
                  ? "Bigger harvests, together"
                  : "From the fields",
              )}
            </h2>
            <span className="text-xs text-muted-foreground">
              {t(shown.length)}
              {t("listings")}
            </span>
          </div>

          <div className="grid items-start gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {shown.slice(0, visible).map((l) => (
              <CropCard key={l.id} listing={l}>
                <PurchaseForm listing={l} me={me} update={update} />
                <Thread listing={l} me={me} update={update} />
              </CropCard>
            ))}
          </div>

          {shown.length > visible && (
            <div className="flex justify-center border-t pt-4">
              <Button
                variant="outline"
                onClick={() => setVisible((v) => v + 24)}
              >
                {t("Load more posts")} ({t(visible)} / {t(shown.length)})
              </Button>
            </div>
          )}

          {shown.length === 0 && (
            <p className="py-12 text-center text-muted-foreground">
              {t("No harvests match your search.")}
            </p>
          )}
        </>
      ) : (
        <div className="space-y-5">
          <h2 className="font-display text-2xl font-semibold">
            {t("Orders & sample requests")}
          </h2>
          {orders.length === 0 && samples.length === 0 && (
            <p className="py-8 text-muted-foreground">{t("No requests yet.")}</p>
          )}
          {orders.map(({ l, o }) => (
            <article key={o.id} className="rounded-lg border bg-card p-4">
              <OrderHeader listing={l} offer={o} />
              <div className="mt-3">
                <DemoDeliveryStatus listing={l} offer={o} me={me} update={update} />
              </div>
            </article>
          ))}
          {samples.map(({ l, s }) => (
            <article
              key={s.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-card p-4"
            >
              <div>
                <p className="flex items-center gap-2 font-semibold">
                  <FlaskConical className="size-4 text-primary" />
                  {t(l.crop)}
                  {t("· Sample request")}
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {t(s.qty)} {t(l.unit)}
                  {t("· ")}
                  {t(personName(l.farmerId))}
                </p>
                <p className="mt-1 text-sm">{t(s.note)}</p>
              </div>
              <Status good={s.status === "approved"}>
                {t(
                  s.status === "pending"
                    ? "Awaiting farmer approval"
                    : s.status === "approved"
                      ? "Sample approved"
                      : "Sample declined",
                )}
              </Status>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}