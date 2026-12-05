import { useState, type FormEvent } from "react";
import { ArrowRight, FlaskConical, ShoppingBasket, Users } from "lucide-react";
import { useLanguage } from "../language-context";
import { GroupFields, field, money, type UpdateFn } from "../market-ui";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import {
  availableQty,
  requestPurchase,
  requestSample,
  validMembers,
  type Listing,
  type Member,
  type Person,
} from "../../lib/market";

interface PurchaseFormProps {
  listing: Listing;
  me: Person;
  update: UpdateFn;
}

export function PurchaseForm({ listing: l, me, update }: PurchaseFormProps) {
  const { t } = useLanguage();
  const [mode, setMode] = useState<"buy" | "group" | "sample" | null>(null);
  const [qty, setQty] = useState("");
  const [price, setPrice] = useState(String(l.price));
  const [note, setNote] = useState("");
  const [members, setMembers] = useState<Member[]>([{ id: me.id, qty: 0 }]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const remaining = availableQty(l);

  function openMode(nextMode: "buy" | "group" | "sample") {
    setError("");
    setNotice("");
    setMode(nextMode);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    setError("");

    const amount =
      mode === "group"
        ? members.reduce((sum, member) => sum + member.qty, 0)
        : Number(qty);

    if (!Number.isFinite(amount) || amount <= 0 || amount > remaining) {
      setError(`Enter a quantity between 0 and ${remaining} ${l.unit}.`);
      return;
    }

    if (mode === "group" && !validMembers(members, "buyer", me.id, amount)) {
      setError("Choose two or three buyers and enter their shares.");
      return;
    }

    if (
      mode !== "sample" &&
      (!Number.isFinite(Number(price)) || Number(price) <= 0)
    ) {
      setError("Enter a positive offer price.");
      return;
    }

    update(l.id, (listing) =>
      mode === "sample"
        ? requestSample(listing, me.id, amount, note)
        : requestPurchase(
            listing,
            me.id,
            amount,
            Number(price),
            mode === "group" ? members : [],
          ),
    );

    setNotice(
      mode === "sample"
        ? "Sample requested · Awaiting farmer approval"
        : "Offer sent · Awaiting farmer approval",
    );
    setMode(null);
    setQty("");
    setNote("");
  }

  return (
    <div className="space-y-2">
      <Button
        className="w-full"
        disabled={remaining <= 0}
        onClick={() => openMode("buy")}
      >
        <ShoppingBasket />
        {t(remaining <= 0 ? "Sold out" : "Make an offer")}
        <ArrowRight className="ml-auto" />
      </Button>

      <div className="grid grid-cols-2 gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={remaining <= 0}
          onClick={() => openMode("group")}
        >
          <Users />
          {t("Group buy")}
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={remaining <= 0}
          onClick={() => openMode("sample")}
        >
          <FlaskConical />
          {t("Ask for sample")}
        </Button>
      </div>

      <Dialog
        open={mode === "buy"}
        onOpenChange={(open) => {
          if (!open) {
            setMode(null);
            setError("");
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Your purchase offer")}</DialogTitle>
            <DialogDescription>
              {t(
                "Enter the quantity and price you would like to offer the farmer.",
              )}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={submit} className="space-y-4">
            <label className="block text-sm font-medium">
              {t("Quantity to buy")} ({t(l.unit)})
              <input
                required
                type="number"
                min="0.01"
                max={remaining}
                step="any"
                aria-label={t(`Quantity to buy for ${l.crop}`)}
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className={`${field} mt-1`}
                placeholder={t("e.g. 20")}
              />
            </label>

            <label className="block text-sm font-medium">
              {t("Your offer (৳/")}
              {t(l.unit)}
              {t(")")}
              <input
                required
                type="number"
                min="0.01"
                step="any"
                aria-label={t(`Offer price for ${l.crop}`)}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className={`${field} mt-1`}
              />
            </label>

            <div className="flex items-center justify-between rounded-md bg-muted px-3 py-3 text-sm">
              <span>{t("Total offer")}</span>
              <strong>{t(money(Number(qty) * Number(price)))}</strong>
            </div>

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {t(error)}
              </p>
            )}
            <Button type="submit" className="w-full">
              {t("Send offer to farmer")}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {(mode === "group" || mode === "sample") && (
        <form onSubmit={submit} className="space-y-3 rounded-lg border p-3">
          <p className="text-sm font-semibold">
            {t(mode === "group" ? "Buy together" : "Request a crop sample")}
          </p>

          {mode === "group" ? (
            <>
              <GroupFields
                role="buyer"
                me={me}
                members={members}
                setMembers={setMembers}
                unit={l.unit}
              />
              <label className="block text-xs font-medium">
                {t("Your offer (৳/")}
                {t(l.unit)}
                {t(")")}
                <input
                  required
                  type="number"
                  min="0.01"
                  step="any"
                  aria-label={t(`Offer price for ${l.crop}`)}
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className={`${field} mt-1`}
                />
              </label>
              <p className="flex justify-between text-sm">
                <span>{t("Total offer")}</span>
                <strong>
                  {t(
                    money(
                      members.reduce((sum, member) => sum + member.qty, 0) *
                        Number(price),
                    ),
                  )}
                </strong>
              </p>
            </>
          ) : (
            <>
              <label className="block text-xs font-medium">
                {t("Sample quantity")} ({t(l.unit)})
                <input
                  required
                  type="number"
                  min="0.01"
                  max={remaining}
                  step="any"
                  aria-label={t(`Sample quantity for ${l.crop}`)}
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className={`${field} mt-1`}
                  placeholder={t("e.g. 1")}
                />
              </label>
              <label className="block text-xs font-medium">
                {t("Note to farmer")}
                <textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t("Quality, size or variety to check…")}
                  className={`${field} mt-1`}
                  rows={2}
                />
              </label>
            </>
          )}

          {error && (
            <p role="alert" className="text-xs text-destructive">
              {t(error)}
            </p>
          )}
          <Button type="submit" className="w-full" size="sm">
            {t(
              mode === "sample"
                ? "Send sample request"
                : "Send offer to farmer",
            )}
          </Button>
        </form>
      )}

      {notice && (
        <p role="status" className="text-xs font-medium text-primary">
          {t(notice)}
        </p>
      )}
    </div>
  );
}