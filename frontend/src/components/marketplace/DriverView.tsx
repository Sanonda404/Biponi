import { useState } from "react";
import { Check, MapPin, Package, Truck } from "lucide-react";
import { useLanguage } from "../language-context";
import { Status, field, money, type UpdateFn } from "../market-ui";
import { Button } from "../ui/button";
import {
  displayId,
  people,
  personName,
  proposeFare,
  type Listing,
  type Person,
} from "../../lib/market";
import { DeliveryStatus } from "./DeliveryStatus";

interface DriverViewProps {
  listings: Listing[];
  me: Person;
  update: UpdateFn;
}

export function DriverView({ listings, me, update }: DriverViewProps) {
  const { t } = useLanguage();
  const [tab, setTab] = useState("all");
  const [fares, setFares] = useState<Record<string, string>>({});
  const [visible, setVisible] = useState(24);

  const jobs = listings.flatMap((l) =>
    l.offers
      .filter((o) => o.status === "accepted" && o.delivery)
      .map((o) => ({ l, o })),
  );
  const shown = jobs.filter(
    ({ o }) =>
      tab === "all" ||
      o.delivery?.driverId === me.id ||
      o.delivery?.fares.some((f) => f.driverId === me.id),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-semibold">
          {t("Harvest delivery board")}
        </h2>
        <div className="flex gap-2">
          <Button
            variant={tab === "all" ? "default" : "outline"}
            onClick={() => setTab("all")}
          >
            <Truck />
            {t("All deliveries")}
          </Button>
          <Button
            variant={tab === "mine" ? "default" : "outline"}
            onClick={() => setTab("mine")}
          >
            <Check />
            {t("My proposals")}
          </Button>
        </div>
      </div>

      <div className="grid items-start gap-5 md:grid-cols-2 lg:grid-cols-3">
        {shown.slice(0, visible).map(({ l, o }) => {
          const d = o.delivery;
          if (!d) return null;
          const mine = d.fares.find(
            (f) => f.driverId === me.id && f.status === "pending",
          );

          return (
            <article
              key={o.id}
              className="space-y-4 rounded-lg border bg-card p-4"
            >
              <div className="flex justify-between gap-2">
                <h3 className="font-display text-xl font-semibold">
                  {t(l.crop)}
                </h3>
                <Status good={d.transport === "open"}>
                  {t(d.transport === "open" ? "Available" : "Occupied")}
                </Status>
              </div>
              <img
                src={l.image}
                alt={t(l.crop)}
                className="aspect-16/7 w-full rounded object-cover"
              />
              <div className="space-y-1 text-sm">
                <p className="flex items-center gap-2">
                  <Package className="size-4 text-primary" />
                  {t(o.qty)} {t(l.unit)}
                </p>
                <p className="flex items-center gap-2">
                  <MapPin className="size-4 text-primary" />
                  {t(l.location)}
                  {t("→ ")}
                  {t(people.find((p) => p.id === o.buyerId)?.location)}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("Buyer: ")}
                  {t(personName(o.buyerId))}
                  {t("· ")}
                  {displayId(o.buyerId)}
                </p>
              </div>

              {d.transport === "open" &&
                (mine ? (
                  <p
                    role="status"
                    className="rounded bg-accent p-3 text-xs text-accent-foreground"
                  >
                    {t("Your fare: ")}
                    {t(money(mine.price))}
                    {t("· Awaiting buyer approval")}
                  </p>
                ) : (
                  <form
                    className="space-y-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      update(l.id, (x) =>
                        proposeFare(x, o.id, me.id, Number(fares[o.id])),
                      );
                    }}
                  >
                    <label className="block text-xs font-medium">
                      {t("Your delivery fare (৳)")}
                      <input
                        required
                        type="number"
                        min="0.01"
                        step="any"
                        aria-label={t(`Delivery fare for ${l.crop}`)}
                        value={fares[o.id] ?? ""}
                        onChange={(e) =>
                          setFares((f) => ({ ...f, [o.id]: e.target.value }))
                        }
                        className={`${field} mt-1`}
                        placeholder={t("e.g. 2500")}
                      />
                    </label>
                    <Button type="submit" className="w-full">
                      <Truck />
                      {t("Send fare to buyer")}
                    </Button>
                  </form>
                ))}

              {d.transport !== "open" && (
                <DeliveryStatus listing={l} offer={o} me={me} update={update} />
              )}
            </article>
          );
        })}
      </div>

      {shown.length > visible && (
        <div className="flex justify-center border-t pt-4">
          <Button variant="outline" onClick={() => setVisible((v) => v + 24)}>
            {t("Load more posts")} ({t(visible)} / {t(shown.length)})
          </Button>
        </div>
      )}

      {shown.length === 0 && (
        <p className="py-12 text-center text-muted-foreground">
          {t(
            tab === "mine"
              ? "No delivery proposals yet."
              : "No confirmed purchases awaiting delivery.",
          )}
        </p>
      )}
    </div>
  );
}