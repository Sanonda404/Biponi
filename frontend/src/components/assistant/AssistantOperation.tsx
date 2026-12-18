import { useEffect, useRef, useState, type FormEvent } from "react";
import { Send } from "lucide-react";
import { api } from "../../api/api";
import { farmerApi } from "../../api/farmer_api";
import { useCropRecommendations } from "../../hooks/use-crop-recommendations";
import { usePriceForecastData } from "../../hooks/use-price-forecast";
import {
  buildFields,
  check,
  displayValue,
  nextQuestion,
  type Collected,
  type CollectContext,
  type FieldDef,
  type Issue,
  type Operation,
} from "../../lib/assistant-collect";
import type { Crop } from "../../types/farmer";
import { field } from "../market-ui";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import CropRecommendationPage from "../../pages/CropRecommendationPage";
import { AssistantPriceAdvisor } from "../../pages/PriceAdvisorPage";

type CollectResponse = {
  updates: { key: string; value: string }[];
  ambiguous: { key: string; options: string[] }[];
};

export type ListingHandoff = {
  crop_id: number;
  quantity: number;
  selling_unit: "kg" | "piece";
  asking_price: number;
  harvest_date: string | null;
  available_from: null;
  expires_at: null;
};

type Props = {
  operation: Operation;
  /** The latest thing the farmer said or typed. A new id means a new answer. */
  utterance: { id: number; text: string } | null;
  /** Show a line in the popup and speak it. */
  onMessage: (text: string) => void;
  /** Tell the popup to use its wide layout while a result page is shown. */
  onWide: (wide: boolean) => void;
  /** Crop listing only: hand the validated values to the existing listing workflow. */
  onListingReady: (data: ListingHandoff, crops: Crop[]) => void;
};

export function AssistantOperation({
  operation,
  utterance,
  onMessage,
  onWide,
  onListingReady,
}: Props) {
  const { language } = useLanguage();
  const lang = language === "bn" ? "bn" : "en";

  const recs = useCropRecommendations();
  const prices = usePriceForecastData();
  const [listingCrops, setListingCrops] = useState<Crop[]>([]);
  const [listingLoaded, setListingLoaded] = useState(operation !== "create_listing");

  const [collected, setCollected] = useState<Collected>({});
  const [issues, setIssues] = useState<Record<string, Issue>>({});
  const [complete, setComplete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");

  // Refs hold the latest values for the async handler.
  const collectedRef = useRef<Collected>({});
  const lastQuestionRef = useRef("");
  const startedRef = useRef(false);
  const handledRef = useRef<number | null>(null);

  const ctx: CollectContext = {
    recs: recs.data,
    priceCrops: [...new Set((prices.data ?? []).map((r) => r.crop))],
    listingCrops,
  };
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  const dataReady =
    operation === "best_crop"
      ? !!recs.data
      : operation === "price_forecast"
        ? !!prices.data
        : listingLoaded && listingCrops.length > 0;
  const dataFailed =
    operation === "best_crop"
      ? !!recs.error
      : operation === "price_forecast"
        ? !!prices.error
        : listingLoaded && listingCrops.length === 0;

  const say = (text: string) => {
    lastQuestionRef.current = text;
    onMessage(text);
  };

  useEffect(() => {
    if (operation !== "create_listing") return;
    let alive = true;
    farmerApi
      .listCrops()
      .then((crops) => alive && setListingCrops(crops))
      .catch(() => undefined)
      .finally(() => alive && setListingLoaded(true));
    return () => {
      alive = false;
    };
  }, [operation]);

  useEffect(() => () => onWide(false), [onWide]);

  // Ask the first question once the real data is loaded.
  useEffect(() => {
    if (startedRef.current) return;
    if (dataFailed) {
      startedRef.current = true;
      say(
        lang === "bn"
          ? "দুঃখিত, তথ্য লোড করা যায়নি। পরে আবার চেষ্টা করুন।"
          : "Sorry, the data could not be loaded. Please try again later.",
      );
      return;
    }
    if (!dataReady) return;
    startedRef.current = true;
    const first = buildFields(operation, ctxRef.current, {}).find((d) => d.required);
    if (first) say(first.question[lang]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataReady, dataFailed]);

  useEffect(() => {
    if (!utterance || handledRef.current === utterance.id) return;
    handledRef.current = utterance.id;
    void handle(utterance.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [utterance?.id]);

  async function handle(text: string) {
    if (!startedRef.current || !dataReady || busy) return;
    setBusy(true);

    try {
      const before = collectedRef.current;
      const first = buildFields(operation, ctxRef.current, before);

      const response = await api.post<CollectResponse>(
        "/api/farmer/assistant/collect",
        {
          operation,
          fields: first.map((d) => ({
            key: d.key,
            kind: d.kind,
            required: d.required,
            description: d.description,
            choices: d.choices,
          })),
          collected: before,
          question: lastQuestionRef.current || null,
          transcript: text,
        },
      );

      const next: Collected = { ...before };
      const found: Record<string, Issue> = {};
      const order = first.map((d) => d.key);

      // Apply updates in field order, rebuilding the fields each time so that
      // a district given in the same sentence narrows the upazila choices.
      const updates = [...response.data.updates].sort(
        (a, b) => order.indexOf(a.key) - order.indexOf(b.key),
      );
      for (const u of updates) {
        const def = buildFields(operation, ctxRef.current, next).find((d) => d.key === u.key);
        if (!def) continue;
        const result = check(def, u.value);
        if (result.ok) next[u.key] = result.value;
        else found[u.key] = { reason: result.reason, raw: u.value, options: result.options };
      }

      for (const a of response.data.ambiguous) {
        if (!(a.key in next) && !found[a.key]) {
          found[a.key] = { reason: "ambiguous", options: a.options };
        }
      }

      // An earlier answer can stop being valid (e.g. the district changed).
      for (const key of Object.keys(next)) {
        const def = buildFields(operation, ctxRef.current, next).find((d) => d.key === key);
        if (!def) continue;
        const result = check(def, next[key]!);
        if (!result.ok) {
          delete next[key];
          found[key] = { reason: result.reason, raw: before[key], options: result.options };
        }
      }

      const changed = JSON.stringify(next) !== JSON.stringify(before);
      collectedRef.current = next;
      setCollected(next);
      setIssues(found);

      const defs = buildFields(operation, ctxRef.current, next);
      const missing = defs.find((d) => d.required && !(d.key in next));

      if (missing) {
        setComplete(false);
        onWide(false);
        say(nextQuestion(missing, lang, found[missing.key]));
        return;
      }

      if (operation === "create_listing") {
        onListingReady(
          {
            crop_id: Number(next.crop),
            quantity: Number(next.quantity),
            selling_unit: next.unit as "kg" | "piece",
            asking_price: Number(next.price),
            harvest_date: next.harvest_date ?? null,
            available_from: null,
            expires_at: null,
          },
          ctxRef.current.listingCrops,
        );
        return;
      }

      setComplete(true);
      onWide(true);
      if (changed || !complete) {
        say(
          lang === "bn"
            ? "সব তথ্য পেয়েছি। নিচে ফলাফল দেখুন। কিছু বদলাতে চাইলে বলুন।"
            : "I have everything. Here is your result. Tell me if you want to change anything.",
        );
      } else {
        say(
          lang === "bn"
            ? "কিছু বদলাতে চাইলে বলুন, যেমন জেলা বা ফসল।"
            : "Tell me if you want to change something, such as the district or crop.",
        );
      }
    } catch {
      say(
        lang === "bn"
          ? "দুঃখিত, আপনার উত্তর বুঝতে সমস্যা হয়েছে। আবার বলুন।"
          : "Sorry, I couldn't understand that. Please say it again.",
      );
    } finally {
      setBusy(false);
    }
  }

  function submitTyped(event: FormEvent) {
    event.preventDefault();
    const text = typed.trim();
    if (!text) return;
    setTyped("");
    void handle(text);
  }

  const defs: FieldDef[] = dataReady ? buildFields(operation, ctx, collected) : [];
  const rows = defs.filter((d) => d.key in collected);
  const month = Number(collected.month);
  const resultKey = JSON.stringify(collected);

  return (
    <div className="space-y-3">
      {rows.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-lg border bg-secondary/40 p-3 text-xs">
          {rows.map((d) => (
            <div key={d.key} className="contents">
              <dt className="text-muted-foreground">{d.label[lang]}</dt>
              <dd className="font-medium">{displayValue(d, collected[d.key]!)}</dd>
            </div>
          ))}
        </dl>
      )}

      {Object.values(issues).length > 0 && !complete && (
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {lang === "bn"
            ? "কিছু তথ্য নিশ্চিত হয়নি। ওপরের প্রশ্নের উত্তর দিন।"
            : "A detail still needs confirming. Please answer the question above."}
        </p>
      )}

      {(
        <form onSubmit={submitTyped} className="flex gap-2">
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className={field}
            disabled={busy}
            aria-label={lang === "bn" ? "লিখে উত্তর দিন" : "Type your answer"}
            placeholder={lang === "bn" ? "বা এখানে লিখুন" : "Or type here"}
          />
          <Button type="submit" size="icon" disabled={busy || !typed.trim()} aria-label="Send">
            <Send />
          </Button>
        </form>
      )}

      {busy && (
        <p className="text-xs text-muted-foreground" role="status">
          {lang === "bn" ? "বুঝে নিচ্ছি…" : "Checking…"}
        </p>
      )}

      {complete && operation === "best_crop" && (
        <CropRecommendationPage
          key={resultKey}
          embedded
          initial={{
            district: collected.district,
            upazila: collected.upazila,
            month: Number.isInteger(month) && month >= 1 && month <= 12 ? month : undefined,
            bigha: collected.bigha,
            spend: collected.spend,
            price: collected.price,
            date: collected.date,
          }}
        />
      )}

      {complete && operation === "price_forecast" && (
        <AssistantPriceAdvisor key={resultKey} crop={collected.crop} price={collected.price} />
      )}
    </div>
  );
}
