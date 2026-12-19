import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowUpRight,
  Clock,
  PackageCheck,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { useLanguage } from '../components/language-context';
import { Button } from '../components/ui/button';
import { usePriceForecast } from '../hooks/use-price-forecast';
import { cropNames, forecastRange, isForecastStale } from '../lib/price-forcast';

type BuyerAdvisorViewProps = {
  crop?: string;
  market?: string;
  initialPrice?: string;
  embedded?: boolean;
  onSelect: (next: { crop: string; market?: string }) => void;
};

type BuyerAction = {
  code: 'stock_now' | 'buy_later' | 'buy_as_needed';
  titleEn: string;
  titleBn: string;
  summaryEn: string;
  summaryBn: string;
  badgeClass: string;
};

function getBuyerAction(signal: string | undefined): BuyerAction {
  if (signal === 'wait') {
    return {
      code: 'stock_now',
      titleEn: 'STOCK UP NOW',
      titleBn: 'এখনই মজুত করুন',
      summaryEn:
        'Prices are projected to rise over the next 14 days. Securing bulk lots or forward contracts now helps protect your margin.',
      summaryBn:
        'আগামী ১৪ দিনে দাম বাড়ার সম্ভাবনা রয়েছে। এখনই পাইকারি লট বা চুক্তি করলে লাভের মার্জিন ধরে রাখা সহজ হবে।',
      badgeClass: 'border-primary/40 bg-primary/10 text-primary',
    };
  }
  if (signal === 'sell_now') {
    return {
      code: 'buy_later',
      titleEn: 'BUY LATER',
      titleBn: 'পরে কিনুন',
      summaryEn:
        'Prices are projected to ease over the next 14 days. Limit bulk stocking today and buy closer to your fulfillment date.',
      summaryBn:
        'আগামী ১৪ দিনে দাম কমার সম্ভাবনা রয়েছে। আজ বড় মজুত না করে চাহিদার কাছাকাছি সময়ে কিনুন।',
      badgeClass: 'border-emerald-600/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
    };
  }
  return {
    code: 'buy_as_needed',
    titleEn: 'BUY AS NEEDED',
    titleBn: 'প্রয়োজনমতো কিনুন',
    summaryEn:
      'No sharp move is signaled. Match purchases to confirmed orders and avoid over-committing warehouse space.',
    summaryBn:
      'বড় কোনো পরিবর্তনের ইঙ্গিত নেই। নিশ্চিত অর্ডার অনুযায়ী কিনুন এবং গুদামে অতিরিক্ত চাপ এড়িয়ে চলুন।',
    badgeClass: 'border-border bg-secondary/60 text-foreground',
  };
}

export function BuyerPriceAdvisorView({
  crop,
  market,
  initialPrice,
  embedded = false,
  onSelect,
}: BuyerAdvisorViewProps) {
  const { language, t } = useLanguage();
  const text = (en: string, bn: string) => (language === 'bn' ? bn : en);
  const { row, crops, markets, loading, error, refetch } = usePriceForecast(crop, market);

  const [input, setInput] = useState(initialPrice ?? '');
  const [targetMax, setTargetMax] = useState('');
  const [today, setToday] = useState<Date | null>(null);

  useEffect(() => setToday(new Date()), []);

  const format = (n: number) =>
    new Intl.NumberFormat(language === 'bn' ? 'bn-BD' : 'en-BD', {
      maximumFractionDigits: 2,
      minimumFractionDigits: 2,
    }).format(n);

  const label = (id: string) => cropNames[id]?.[language === 'bn' ? 1 : 0] ?? t(id);
  const range = row ? forecastRange(row, input) : null;
  const parsedTarget = targetMax.trim() === '' ? null : Number(targetMax);
  const validTarget = parsedTarget !== null && Number.isFinite(parsedTarget) && parsedTarget > 0;
  const action = getBuyerAction(row?.signal);

  return (
    <div className={embedded ? '' : 'min-h-screen bg-background'}>
      <main className={embedded ? 'space-y-5' : 'mx-auto max-w-5xl space-y-7 px-4 py-8 sm:py-12'}>
        {!embedded && (
          <div className="max-w-2xl">
            <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-primary">
              <PackageCheck className="size-5" />
              {text('BIPONI · BUYER INSIGHTS', 'বিপণি · ক্রেতার পরামর্শ')}
            </p>
            <h1 className="font-display text-3xl font-bold sm:text-4xl">
              {text('Procurement & Stocking Advisor', 'সংগ্রহ ও মজুত পরামর্শ')}
            </h1>
            <p className="mt-3 leading-relaxed text-muted-foreground">
              {text(
                'Check whether to lock in supply now or wait for softer prices. Pick a crop and market to compare expected range against your target cost.',
                'এখনই সরবরাহ নিশ্চিত করবেন নাকি কম দামের অপেক্ষা করবেন তা যাচাই করুন। ফসল ও বাজার বেছে নিয়ে প্রত্যাশিত দামের সাথে আপনার লক্ষ্য খরচ মেলান।',
              )}
            </p>
          </div>
        )}

        {loading ? (
          <p role="status" className="p-8 text-center">
            {text('Loading procurement forecasts…', 'সংগ্রহের পূর্বাভাস লোড হচ্ছে…')}
          </p>
        ) : error ? (
          <section className="mx-auto max-w-lg space-y-4 rounded-xl border bg-card p-8 text-center">
            <h2 className="text-xl font-bold">
              {text('Forecasts are unavailable right now', 'পূর্বাভাস এখন পাওয়া যাচ্ছে না')}
            </h2>
            <p>
              {text(
                'Please try again, or return to the marketplace.',
                'আবার চেষ্টা করুন অথবা বাজারে ফিরে যান।',
              )}
            </p>
            <div className="flex justify-center gap-2">
              <Button onClick={refetch}>{text('Try again', 'আবার চেষ্টা করুন')}</Button>
              <Button variant="outline" asChild>
                <Link to="/">{text('Back to marketplace', 'বাজারে ফিরুন')}</Link>
              </Button>
            </div>
          </section>
        ) : !row ? (
          <section className="rounded-xl border bg-card p-8 text-center">
            <PackageCheck className="mx-auto mb-3 size-10 text-primary" />
            <h2 className="text-xl font-semibold">
              {text('No forecasts yet', 'এখনও কোনো পূর্বাভাস নেই')}
            </h2>
            <p className="mt-2 text-muted-foreground">
              {text(
                'Model data will appear here once forecasts are published.',
                'পূর্বাভাস প্রকাশিত হলে মডেলের তথ্য এখানে দেখা যাবে।',
              )}
            </p>
          </section>
        ) : (
          <div className="grid items-start gap-6 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1.4fr)]">
            <section className="space-y-5 rounded-xl border bg-card p-5 sm:p-6">
              <h2 className="text-lg font-semibold">
                {text('Crop, market & budget', 'ফসল, বাজার ও বাজেট')}
              </h2>

              <label className="block space-y-2 text-sm font-medium">
                <span>{text('Crop', 'ফসল')}</span>
                <select
                  className="w-full rounded-md border bg-background p-3"
                  aria-label={text('Crop', 'ফসল')}
                  value={row.crop}
                  onChange={(e) => onSelect({ crop: e.target.value })}
                >
                  {crops.map((id) => (
                    <option key={id} value={id}>
                      {label(id)}
                    </option>
                  ))}
                </select>
              </label>

              {row.source === 'rtfp' ? (
                <label className="block space-y-2 text-sm font-medium">
                  <span>{text('Market', 'বাজার')}</span>
                  <select
                    className="w-full rounded-md border bg-background p-3"
                    aria-label={text('Market', 'বাজার')}
                    value={row.market}
                    onChange={(e) => onSelect({ crop: row.crop, market: e.target.value })}
                  >
                    {markets.map((name) => (
                      <option key={name} value={name}>
                        {name === 'Market Average' ? text('Market Average', 'বাজারের গড়') : t(name)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="rounded-lg bg-muted p-3 text-sm">
                  <span className="text-muted-foreground">{text('Market', 'বাজার')}: </span>
                  {text('National', 'জাতীয়')}
                </div>
              )}

              <label className="block space-y-2 text-sm font-medium">
                <span>{text("Today's quote (BDT/kg)", 'আজকের দর (টাকা/কেজি)')}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={format(row.current)}
                  className="w-full rounded-md border bg-background p-3"
                  aria-invalid={!range}
                />
              </label>

              <label className="block space-y-2 text-sm font-medium">
                <span>{text('Max target cost (optional, BDT/kg)', 'সর্বোচ্চ লক্ষ্য খরচ (ঐচ্ছিক, টাকা/কেজি)')}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={targetMax}
                  onChange={(e) => setTargetMax(e.target.value)}
                  placeholder={range ? format(range.expected) : format(row.current)}
                  className="w-full rounded-md border bg-background p-3"
                />
              </label>

              {!range && (
                <p role="alert" className="text-sm text-destructive">
                  {text('Enter a valid price greater than zero.', 'শূন্যের বেশি একটি সঠিক দাম লিখুন।')}
                </p>
              )}
            </section>

            <div className="space-y-4">
              <section className="overflow-hidden rounded-xl border bg-card">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-4">
                  <h2 className="text-lg font-semibold">{label(row.crop)}</h2>
                  <span className="rounded-full border bg-muted px-3 py-1 text-xs font-medium">
                    {text('Volatility', 'দামের ওঠানামা')}:{' '}
                    {row.volatility === 'low'
                      ? text('Low', 'কম')
                      : row.volatility === 'medium'
                        ? text('Medium', 'মাঝারি')
                        : text('High', 'বেশি')}
                  </span>
                </div>

                <div className="space-y-5 p-6">
                  {row.method === 'band' ? (
                    <>
                      <div className="flex items-center gap-2 text-sm font-medium text-primary">
                        <Clock className="size-4" />
                        {text(
                          'Based on 5 years of seasonal history',
                          '৫ বছরের মৌসুমি দামের ইতিহাসের ভিত্তিতে',
                        )}
                      </div>
                      <h3 className="text-lg font-medium">
                        {text('Typical range over the next 3 months', 'আগামী ৩ মাসে সাধারণ দামের সীমা')}
                      </h3>
                    </>
                  ) : (
                    <>
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        {action.code === 'buy_later' ? (
                          <TrendingDown className="size-4 text-emerald-600" />
                        ) : (
                          <TrendingUp className="size-4 text-primary" />
                        )}
                        {text('14-day procurement outlook', 'আগামী ১৪ দিনের সংগ্রহ পূর্বাভাস')}
                      </div>

                      <div className={`rounded-lg border p-4 ${action.badgeClass}`}>
                        <h3 className="text-2xl font-bold">
                          {text(action.titleEn, action.titleBn)}
                        </h3>
                        <p className="mt-1.5 text-sm leading-relaxed text-foreground">
                          {text(action.summaryEn, action.summaryBn)}
                        </p>
                        <p className="mt-2 text-xs font-medium">
                          {text('Expected price move', 'সম্ভাব্য দামের পরিবর্তন')}:{' '}
                          {row.change_pct > 0 ? '+' : ''}
                          {format(row.change_pct)}%
                        </p>
                      </div>

                      <h3 className="text-lg font-medium">
                        {text('Expected price range', 'সম্ভাব্য দামের সীমা')}
                      </h3>
                    </>
                  )}

                  {range ? (
                    <>
                      <p
                        data-testid="buyer-forecast-range"
                        className="font-display text-3xl font-bold text-primary sm:text-4xl"
                      >
                        {format(range.low)}{' '}
                        <span className="text-xl font-normal text-muted-foreground">
                          {text('to', 'থেকে')}
                        </span>{' '}
                        {format(range.high)}{' '}
                        <span className="block pt-2 text-sm font-medium text-muted-foreground">
                          {text('BDT/kg', 'টাকা/কেজি')}
                        </span>
                      </p>

                      {row.method === 'ensemble' && (
                        <p className="text-sm text-muted-foreground">
                          {text('Expected price', 'সম্ভাব্য দাম')}: {format(range.expected)}{' '}
                          {text('BDT/kg', 'টাকা/কেজি')}
                        </p>
                      )}

                      {validTarget && (
                        <p className="rounded-lg border bg-muted/60 px-3.5 py-2.5 text-sm">
                          {parsedTarget >= range.expected
                            ? text(
                                'Within budget: expected price fits your target ceiling.',
                                'বাজেটের মধ্যে: প্রত্যাশিত দাম আপনার লক্ষ্য সীমার ভেতরে আছে।',
                              )
                            : text(
                                'Above budget: wait for a dip or negotiate below your target.',
                                'বাজেটের বাইরে: দাম কমার অপেক্ষা করুন বা লক্ষ্যের নিচে দরদাম করুন।',
                              )}
                        </p>
                      )}
                    </>
                  ) : (
                    <p className="text-muted-foreground">
                      {text('Correct your price to see the range.', 'দামের সীমা দেখতে সঠিক দাম লিখুন।')}
                    </p>
                  )}

                  <div className="flex gap-2 border-t pt-4 text-xs leading-relaxed text-muted-foreground">
                    <ShieldCheck className="size-4 shrink-0" />
                    <p>
                      {text('Based on prices up to', 'যে তারিখ পর্যন্ত দামের ভিত্তিতে')}: {t(row.ref_date)}.{' '}
                      {text(
                        'Estimates, not guarantees — factor in storage and spoilage costs.',
                        'এগুলো অনুমান, নিশ্চয়তা নয় — গুদাম ও পচনজনিত খরচ হিসাব করুন।',
                      )}
                    </p>
                  </div>
                </div>
              </section>

              {today && isForecastStale(row.ref_date, today) && (
                <p role="status" className="rounded-lg border bg-muted p-4 text-sm leading-relaxed">
                  {text(
                    'Older data: reference prices are more than 30 days old. Confirm live farm offers before stocking.',
                    'পুরোনো তথ্য: দামের তথ্য ৩০ দিনের বেশি পুরোনো। মজুতের আগে সরাসরি খামারের প্রস্তাব যাচাই করুন।',
                  )}
                </p>
              )}

              {!embedded && (
                <Button variant="outline" asChild>
                  <Link to="/buy-requests/new">
                    {text('Post a buy request', 'ক্রয়ের অনুরোধ পোস্ট করুন')}
                    <ArrowUpRight />
                  </Link>
                </Button>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

function BuyerPriceAdvisor() {
  const [searchParams, setSearchParams] = useSearchParams();
  const updateSearch = (next: { crop: string; market?: string }) => {
    const params = new URLSearchParams();
    params.set('crop', next.crop);
    if (next.market) params.set('market', next.market);
    setSearchParams(params, { replace: true });
  };
  return (
    <BuyerPriceAdvisorView
      crop={searchParams.get('crop') ?? undefined}
      market={searchParams.get('market') ?? undefined}
      onSelect={updateSearch}
    />
  );
}

export default BuyerPriceAdvisor;