import { MapPin, Truck } from "lucide-react";
import { useLanguage } from "../language-context";
import { ApprovalButtons, money, type UpdateFn } from "../market-ui";
import { Button } from "../ui/button";
import {
  ownsOffer,
  personName,
  respondFare,
  useOwnDriver as assignOwnDriver,
  type Listing,
  type Offer,
  type Person,
} from "../../lib/market";

interface DemoDeliveryStatusProps {
  listing: Listing;
  offer: Offer;
  me: Person;
  update: UpdateFn;
}

/**
 * VITE_DEMO_MODE only: the simulated delivery of the in-memory demo listings (mock
 * identities). Real deliveries use DeliveryStatus with data from the transport API.
 */
export function DemoDeliveryStatus({
  listing: l,
  offer: o,
  me,
  update,
}: DemoDeliveryStatusProps) {
  const { t } = useLanguage();
  const d = o.delivery;
  if (!d) return null;
  const buyer = ownsOffer(o, me.id);

  return (
    <div className="space-y-3 border-t pt-3 text-sm">
      <p className="flex items-center gap-2 font-medium">
        <Truck className="size-4 text-primary" />
        {t(
          d.transport === "open"
            ? "Delivery · Waiting for an approved driver"
            : d.transport === "own"
              ? "Occupied by buyer’s own driver"
              : `Driver confirmed · ${personName(d.driverId ?? "")}`,
        )}
      </p>

      {d.transport === "open" && buyer && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => update(l.id, (x) => assignOwnDriver(x, o.id, me.id))}
        >
          <Truck />
          {t("I already have a driver")}
        </Button>
      )}

      {d.transport === "open" &&
        d.fares.map((f) => (
          <div key={f.id} className="space-y-2 border-l-2 border-accent pl-3">
            <p className="font-medium">
              {t(personName(f.driverId))}
              {t("· ")}
              {t(money(f.price))}
            </p>
            <p className="text-xs text-muted-foreground">
              {t(
                f.status === "pending"
                  ? "Fare proposed · Awaiting buyer approval"
                  : "Fare declined",
              )}
            </p>
            {f.status === "pending" && buyer && (
              <ApprovalButtons
                acceptText="Confirm driver & fare"
                onAccept={() =>
                  update(l.id, (x) => respondFare(x, o.id, f.id, me.id, true))
                }
                onReject={() =>
                  update(l.id, (x) => respondFare(x, o.id, f.id, me.id, false))
                }
              />
            )}
          </div>
        ))}

      {d.transport !== "open" && (
        <>
          <p className="text-xs text-muted-foreground">
            {t(d.fare ? `Approved fare: ${money(d.fare)} · ` : "")}
            {t(
              d.progress >= 100
                ? "Delivered"
                : `Simulated location: ${d.progress}% of the way from ${l.location}`,
            )}
          </p>
          <progress
            aria-label={t("Simulated delivery progress")}
            value={d.progress}
            max={100}
            className="h-2 w-full overflow-hidden rounded-full"
          />
          {d.driverId === me.id && d.progress < 100 && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                update(l.id, (x) => ({
                  ...x,
                  offers: x.offers.map((offer) =>
                    offer.id === o.id && offer.delivery
                      ? {
                          ...offer,
                          delivery: {
                            ...offer.delivery,
                            progress: Math.min(100, offer.delivery.progress + 25),
                          },
                        }
                      : offer,
                  ),
                }))
              }
            >
              <MapPin />
              {t("Update location (simulate)")}
            </Button>
          )}
        </>
      )}
    </div>
  );
}