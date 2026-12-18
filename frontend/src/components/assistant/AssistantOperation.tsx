import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Send, X } from "lucide-react";
import { api } from "../../api/api";
import { buyRequestsApi } from "../../api/buyRequestsApi";
import { farmerApi } from "../../api/farmer_api";
import { useCropRecommendations } from "../../hooks/use-crop-recommendations";
import { usePriceForecastData } from "../../hooks/use-price-forecast";
import {
  errorText,
  parseYesNo,
  planBid,
  planNegotiation,
  type Plan,
} from "../../lib/assistant-actions";
import {
  autoFill,
  buildFields,
  candidateRequests,
  check,
  displayValue,
  explainNoMatch,
  findMissing,
  issueFor,
  nextQuestion,
  type Collected,
  type CollectContext,
  type FieldDef,
  type Issue,
  type Operation,
} from "../../lib/assistant-collect";
import { locationApi } from "../../lib/location-api";
import { tradeApi } from "../../lib/trade-api";
import type { MyLocation, Thread, ThreadDetail } from "../../lib/trade-types";
import type { BuyRequestItem } from "../../types/buyRequests";
import type { Crop } from "../../types/farmer";
import { field } from "../market-ui";
import { useLanguage } from "../language-context";
import { Button } from "../ui/button";
import { ThreadView } from "../trade/ThreadView";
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

type Phase = "collecting" | "confirming" | "done";

const todayInDhaka = () =>
  new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Dhaka" });

export function AssistantOperation({
  operation,
  utterance,
  onMessage,
  onWide,
  onListingReady,
}: Props) {
  const { language } = useLanguage();
  const lang = language === "bn" ? "bn" : "en";
  const writes = operation === "negotiation_reply" || operation === "bid_on_request";

  const recs = useCropRecommendations();
  const prices = usePriceForecastData();
  const [listingCrops, setListingCrops] = useState<Crop[]>([]);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [requests, setRequests] = useState<BuyRequestItem[]>([]);
  const [location, setLocation] = useState<MyLocation | null>(null);
  const [loaded, setLoaded] = useState(
    operation === "best_crop" || operation === "price_forecast",
  );

  const [collected, setCollected] = useState<Collected>({});
  const [issues, setIssues] = useState<Record<string, Issue>>({});
  const [complete, setComplete] = useState(false);
  const [phase, setPhase] = useState<Phase>("collecting");
  const [plan, setPlan] = useState<Plan | null>(null);
  const [detail, setDetail] = useState<ThreadDetail | null>(null);
  const [outcome, setOutcome] = useState("");
  const [busy, setBusy] = useState(false);
  const [typed, setTyped] = useState("");

  // Refs hold the latest values for the async handlers.
  const collectedRef = useRef<Collected>({});
  const phaseRef = useRef<Phase>("collecting");
  const planRef = useRef<Plan | null>(null);
  const lastQuestionRef = useRef("");
  const startedRef = useRef(false);
  const queuedRef = useRef<string | null>(null);
  const handledRef = useRef<number | null>(null);
  const requestsCropRef = useRef<string | null>(null);
  const runningRef = useRef(false);

  const ctx: CollectContext = {
    recs: recs.data,
    priceCrops: [...new Set((prices.data ?? []).map((r) => r.crop))],
    listingCrops,
    threads,
    requests,
  };
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  const dataReady =
    operation === "best_crop"
      ? !!recs.data
      : operation === "price_forecast"
        ? !!prices.data
        : operation === "negotiation_reply"
          ? loaded && threads.some((t) => t.my_role === "farmer")
          : loaded && listingCrops.length > 0;
  const dataFailed =
    operation === "best_crop"
      ? !!recs.error
      : operation === "price_forecast"
        ? !!prices.error
        : loaded && !dataReady;

  const say = (text: string) => {
    lastQuestionRef.current = text;
    onMessage(text);
  };

  const setPhaseBoth = (value: Phase) => {
    phaseRef.current = value;
    setPhase(value);
  };

  // Load what this operation needs from the existing endpoints.
  useEffect(() => {
    if (operation === "best_crop" || operation === "price_forecast") return;
    let alive = true;
    const done = () => alive && setLoaded(true);

    if (operation === "create_listing") {
      farmerApi.listCrops().then((c) => alive && setListingCrops(c)).catch(() => undefined).finally(done);
    } else if (operation === "negotiation_reply") {
      tradeApi
        .negotiations({ status: "open", page_size: 100 })
        .then((page) => alive && setThreads(page.items))
        .catch(() => undefined)
        .finally(done);
    } else {
      Promise.all([
        farmerApi.listCrops().then((c) => alive && setListingCrops(c)).catch(() => undefined),
        locationApi.mine().then((l) => alive && setLocation(l)).catch(() => undefined),
      ]).finally(done);
    }
    return () => {
      alive = false;
    };
  }, [operation]);

  useEffect(() => () => onWide(false), [onWide]);

  // Ask the first question once the real data is loaded. If the farmer already
  // gave details in the sentence that started this, use them instead.
  useEffect(() => {
    if (startedRef.current) return;
    if (dataFailed) {
      startedRef.current = true;
      say(failureText(operation, lang));
      return;
    }
    if (!dataReady) return;
    startedRef.current = true;
    if (queuedRef.current) {
      const text = queuedRef.current;
      queuedRef.current = null;
      void handle(text);
      return;
    }
    const first = findMissing(buildFields(operation, ctxRef.current, {}), {});
    if (first) say(first.question[lang]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataReady, dataFailed]);

  useEffect(() => {
    if (!utterance || handledRef.current === utterance.id) return;
    handledRef.current = utterance.id;
    if (!startedRef.current) {
      queuedRef.current = utterance.text;
      return;
    }
    void handle(utterance.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [utterance?.id]);

  // Open the chosen discussion inside the popup.
  useEffect(() => {
    if (operation !== "negotiation_reply" || !collected.thread) {
      setDetail(null);
      return;
    }
    let alive = true;
    tradeApi
      .negotiation(collected.thread)
      .then((d) => {
        if (!alive) return;
        setDetail(d);
        onWide(true);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [operation, collected.thread]);

  function failureText(op: Operation, l: "en" | "bn") {
    if (op === "negotiation_reply") {
      return l === "bn"
        ? "ক্রেতাদের সাথে আপনার কোনো খোলা আলোচনা নেই।"
        : "You have no open discussions with buyers yet.";
    }
    return l === "bn"
      ? "দুঃখিত, তথ্য লোড করা যায়নি। পরে আবার চেষ্টা করুন।"
      : "Sorry, the data could not be loaded. Please try again later.";
  }

  function buildPlan(next: Collected) {
    if (operation === "negotiation_reply") {
      const thread =
        detail && detail.thread_id === next.thread
          ? detail
          : ctxRef.current.threads.find((t) => t.thread_id === next.thread);
      return planNegotiation(thread, next, lang);
    }
    const request = ctxRef.current.requests.find((r) => r.request_id === next.request);
    return planBid(request, next, location, todayInDhaka(), lang);
  }

  const confirmPrompt =
    lang === "bn"
      ? "পাঠাব? নিশ্চিত করতে হ্যাঁ বলুন, বাতিল করতে না বলুন।"
      : "Should I send this? Say yes to confirm, or no to cancel.";

  async function execute() {
    const current = planRef.current;
    if (!current || runningRef.current) return;
    runningRef.current = true;
    setBusy(true);

    try {
      if (current.kind === "negotiation") {
        let sentOffer = false;
        try {
          if (current.price !== null && current.quantity !== null) {
            const updated = await tradeApi.makeOffer(current.threadId, {
              parent_offer_id: current.parentOfferId,
              price_per_kg: String(current.price),
              quantity_kg: String(current.quantity),
              delivery_date: current.deliveryDate,
              delivery_terms: current.deliveryTerms,
            });
            sentOffer = true;
            setDetail(updated);
          }
          if (current.message) {
            await tradeApi.sendMessage(current.threadId, current.message, crypto.randomUUID());
            setDetail(await tradeApi.negotiation(current.threadId));
          }
        } catch (error) {
          const why = errorText(error, lang);
          const partial = sentOffer
            ? lang === "bn"
              ? "আপনার দাম পাঠানো হয়েছে, কিন্তু বার্তাটি যায়নি। "
              : "Your offer was sent, but the message was not. "
            : "";
          setPhaseBoth("collecting");
          setPlan(null);
          planRef.current = null;
          say(`${partial}${why}`);
          return;
        }
        const ok = lang === "bn" ? "হয়ে গেছে। আপনার উত্তর পাঠানো হয়েছে।" : "Done. Your reply was sent.";
        setOutcome(ok);
        say(ok);
      } else {
        try {
          await buyRequestsApi.createBid(current.requestId, current.body);
        } catch (error) {
          setPhaseBoth("collecting");
          setPlan(null);
          planRef.current = null;
          say(errorText(error, lang));
          return;
        }
        const ok =
          lang === "bn"
            ? `হয়ে গেছে। ${current.buyer}-কে আপনার অফার পাঠানো হয়েছে।`
            : `Done. Your offer was sent to ${current.buyer}.`;
        setOutcome(ok);
        say(ok);
      }
      setPhaseBoth("done");
      setPlan(null);
      planRef.current = null;
    } finally {
      runningRef.current = false;
      setBusy(false);
    }
  }

  function cancelPlan() {
    setPlan(null);
    planRef.current = null;
    setPhaseBoth("collecting");
    collectedRef.current = {};
    setCollected({});
    setIssues({});
    setDetail(null);
    onWide(false);
    const first = findMissing(buildFields(operation, ctxRef.current, {}), {});
    say(
      `${lang === "bn" ? "ঠিক আছে, বাতিল করলাম। " : "Okay, cancelled. "}${first ? first.question[lang] : ""}`,
    );
  }

  async function handle(text: string) {
    if (!startedRef.current || busy || runningRef.current) return;

    if (phaseRef.current === "confirming") {
      const answer = parseYesNo(text);
      if (answer === "yes") return void execute();
      if (answer === "no") return cancelPlan();
    }
    if (phaseRef.current === "done") {
      setPhaseBoth("collecting");
      setOutcome("");
    }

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
            required: d.required || !!d.anyOf,
            description: d.description,
            choices: d.choices,
          })),
          collected: before,
          question: lastQuestionRef.current || null,
          transcript: text,
          today: todayInDhaka(),
        },
      );

      let next: Collected = { ...before };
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

      // Buyer posts depend on the crop: load them from the existing endpoint.
      if (operation === "bid_on_request" && next.crop && next.crop !== requestsCropRef.current) {
        try {
          const list = await buyRequestsApi.listBuyRequests({
            crop_id: Number(next.crop),
            status: "open",
            eligible_for_me: true,
          });
          requestsCropRef.current = next.crop;
          ctxRef.current = { ...ctxRef.current, requests: list };
          setRequests(list);
        } catch (error) {
          collectedRef.current = next;
          setCollected(next);
          say(errorText(error, lang));
          return;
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
      next = autoFill(operation, ctxRef.current, next);

      const changed = JSON.stringify(next) !== JSON.stringify(before);
      collectedRef.current = next;
      setCollected(next);
      setIssues(found);

      const defs = buildFields(operation, ctxRef.current, next);
      const missing = findMissing(defs, next);

      if (operation === "bid_on_request" && next.crop) {
        const noPosts = ctxRef.current.requests.length === 0;
        const noFit =
          !!next.price && candidateRequests(ctxRef.current.requests, next).length === 0;
        if (noPosts || noFit) {
          setComplete(false);
          say(explainNoMatch(ctxRef.current.requests, next, lang));
          return;
        }
      }

      if (missing) {
        setComplete(false);
        if (writes) setPhaseBoth("collecting");
        if (!writes) onWide(false);
        say(nextQuestion(missing, lang, issueFor(missing, defs, found)));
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

      if (writes) {
        const built = buildPlan(next);
        if (!built.ok) {
          say(built.reason);
          return;
        }
        planRef.current = built.plan;
        setPlan(built.plan);
        setPhaseBoth("confirming");
        onWide(true);
        say(`${built.plan.lines.join(". ")}. ${confirmPrompt}`);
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

      {Object.values(issues).length > 0 && phase !== "confirming" && !complete && (
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {lang === "bn"
            ? "কিছু তথ্য নিশ্চিত হয়নি। ওপরের প্রশ্নের উত্তর দিন।"
            : "A detail still needs confirming. Please answer the question above."}
        </p>
      )}

      {plan && phase === "confirming" && (
        <div className="space-y-2 rounded-lg border border-primary/40 bg-primary/5 p-3" role="alertdialog" aria-label={lang === "bn" ? "নিশ্চিত করুন" : "Please confirm"}>
          <p className="text-sm font-semibold">
            {lang === "bn" ? "এটা পাঠাব?" : "Send this?"}
          </p>
          <ul className="space-y-0.5 text-sm">
            {plan.lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <div className="flex gap-2 pt-1">
            <Button className="flex-1" onClick={() => void execute()} disabled={busy}>
              <Check />
              {lang === "bn" ? "হ্যাঁ, পাঠান" : "Yes, send"}
            </Button>
            <Button className="flex-1" variant="outline" onClick={cancelPlan} disabled={busy}>
              <X />
              {lang === "bn" ? "বাতিল" : "Cancel"}
            </Button>
          </div>
        </div>
      )}

      {phase === "done" && outcome && (
        <p className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-sm font-medium" role="status">
          {outcome}
        </p>
      )}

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

      {busy && (
        <p className="text-xs text-muted-foreground" role="status">
        {lang === "bn" ? "বুঝে নিচ্ছি…" : "Checking…"}
        </p>
      )}

      {operation === "negotiation_reply" && detail && (
        <ThreadView
          key={detail.thread_id}
          thread={detail}
          onChange={setDetail}
          onConflict={() =>
            void tradeApi.negotiation(detail.thread_id).then(setDetail).catch(() => undefined)
          }
        />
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
  
