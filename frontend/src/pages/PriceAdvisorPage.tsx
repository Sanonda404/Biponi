import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowUpRight, Clock, ShieldCheck, TrendingUp, Wheat } from 'lucide-react';
import { useLanguage } from '../components/language-context';
import { Button } from '../components/ui/button';
import { usePriceForecast } from '../hooks/use-price-forecast';
import { cropNames, forecastRange,isForecastStale } from '../lib/price-forcast';

type PriceAdvisorViewProps = {
  crop?: string;
  market?: string;
  initialPrice?: string;
  embedded?: boolean;
  onSelect: (next: { crop: string; market?: string }) => void;
};

export function PriceAdvisorView({ crop, market, initialPrice, embedded = false, onSelect }: PriceAdvisorViewProps) {
  const { language, t } = useLanguage();
  const text = (en: string, bn: string) => language === 'bn' ? bn : en;
  const { row, crops, markets, loading, error, refetch } = usePriceForecast(crop, market);
  const updateSearch = onSelect;
  const [input, setInput] = useState(initialPrice ?? '');
  const [today, setToday] = useState<Date | null>(null);
  useEffect(() => setToday(new Date()), []);
  const format = (n: number) => new Intl.NumberFormat(language === 'bn' ? 'bn-BD' : 'en-BD', { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(n);
  const label = (id: string) => cropNames[id]?.[language === 'bn' ? 1 : 0] ?? t(id);
  const range = row ? forecastRange(row, input) : null;
     
    return <div className={embedded ? '' : 'min-h-screen bg-background'}>
    <main className={embedded ? 'space-y-5' : 'mx-auto max-w-5xl space-y-7 px-4 py-8 sm:py-12'}>
      {!embedded && <div className="max-w-2xl"><p className="mb-3 flex items-center gap-2 text-sm font-semibold text-primary"><Wheat className="size-5" />{text('BIPONI · FARMER INSIGHTS', 'বিপণি · কৃষকের পরামর্শ')}</p><h1 className="font-display text-3xl font-bold sm:text-4xl">{text('Crop Price Advisor', 'ফসলের মূল্য পরামর্শ')}</h1><p className="mt-3 leading-relaxed text-muted-foreground">{text('A clearer picture of what your harvest could earn. Choose a crop and use your local price to explore the forecast.', 'আপনার ফসলের সম্ভাব্য দাম বুঝুন। ফসল বেছে নিয়ে স্থানীয় দাম দিয়ে পূর্বাভাস দেখুন।')}</p></div>}
  {loading ? <p role="status" className="p-8 text-center">{text('Loading your forecasts…', 'পূর্বাভাস লোড হচ্ছে…')}</p> : error ? <section className="mx-auto max-w-lg space-y-4 rounded-xl border bg-card p-8 text-center"><h2 className="text-xl font-bold">{text('Forecasts are unavailable right now', 'পূর্বাভাস এখন পাওয়া যাচ্ছে না')}</h2><p>{text('Please try again, or return to the marketplace.', 'আবার চেষ্টা করুন অথবা বাজারে ফিরে যান।')}</p><Button onClick={refetch}>{text('Try again', 'আবার চেষ্টা করুন')}</Button><Button variant="outline" asChild><Link to="/">{text('Back to marketplace', 'বাজারে ফিরুন')}</Link></Button></section> : !row ? <section className="rounded-xl border bg-card p-8 text-center"><Wheat className="mx-auto mb-3 size-10 text-primary" /><h2 className="text-xl font-semibold">{text('No forecasts yet', 'এখনও কোনো পূর্বাভাস নেই')}</h2><p className="mt-2 text-muted-foreground">{text('Your model data will appear here when it is available.', 'মডেলের তথ্য পাওয়া গেলে এখানে দেখা যাবে।')}</p></section> : <div className="grid items-start gap-6 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1.4fr)]">
        <section className="space-y-5 rounded-xl border bg-card p-5 sm:p-6">
          <h2 className="text-lg font-semibold">{text('Your crop & market', 'আপনার ফসল ও বাজার')}</h2>
          <label className="block space-y-2 text-sm font-medium"><span>{text('Crop', 'ফসল')}</span><select className="w-full rounded-md border bg-background p-3" aria-label={text('Crop', 'ফসল')} value={row.crop} onChange={e => updateSearch({ crop: e.target.value })}>{crops.map(id => <option key={id} value={id}>{label(id)}</option>)}</select></label>
          {row.source === 'rtfp' ? <label className="block space-y-2 text-sm font-medium"><span>{text('Market', 'বাজার')}</span><select className="w-full rounded-md border bg-background p-3" aria-label={text('Market', 'বাজার')} value={row.market} onChange={e => updateSearch({ crop: row.crop, market: e.target.value })}>{markets.map(name => <option key={name} value={name}>{name === 'Market Average' ? text('Market Average', 'বাজারের গড়') : t(name)}</option>)}</select></label> : <div className="rounded-lg bg-muted p-3 text-sm"><span className="text-muted-foreground">{text('Market', 'বাজার')}: </span>{text('National', 'জাতীয়')}</div>}
          <label className="block space-y-2 text-sm font-medium"><span>{text("Enter today's price (BDT/kg)", 'আজকের দাম লিখুন (টাকা/কেজি)')}</span><input type="text" inputMode="decimal" aria-label={text("Enter today's price (BDT/kg)", 'আজকের দাম লিখুন (টাকা/কেজি)')} value={input} onChange={e => setInput(e.target.value)} placeholder={format(row.current)} className="w-full rounded-md border bg-background p-3" aria-invalid={!range} /></label>
          <p className="text-xs leading-relaxed text-muted-foreground">{text('Leave blank to use the model’s current price', 'খালি রাখলে মডেলের বর্তমান দাম ব্যবহার হবে')}: {format(row.current)} {text('BDT/kg', 'টাকা/কেজি')}.</p>
          {!range && <p role="alert" className="text-sm text-destructive">{text('Enter a valid price greater than zero.', 'শূন্যের বেশি একটি সঠিক দাম লিখুন।')}</p>}
        </section>
        <div className="space-y-4">
          <section className="overflow-hidden rounded-xl border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b px-6 py-4"><h2 className="text-lg font-semibold">{label(row.crop)}</h2><span className="rounded-full border bg-muted px-3 py-1 text-xs font-medium">{text('Volatility', 'দামের ওঠানামা')}: {row.volatility === 'low' ? text('Low', 'কম') : row.volatility === 'medium' ? text('Medium', 'মাঝারি') : text('High', 'বেশি')}</span></div>
            <div className="space-y-5 p-6">
              {row.method === 'band' ? <><div className="flex items-center gap-2 text-sm font-medium text-primary"><Clock className="size-4" />{text('Based on 5 years of price history', '৫ বছরের দামের ইতিহাসের ভিত্তিতে')}</div><h3 className="text-lg font-medium">{text('Typical range over the next 3 months', 'আগামী ৩ মাসে সাধারণ দামের সীমা')}</h3></> : <><div className="flex items-center gap-2 text-sm text-muted-foreground"><TrendingUp className="size-4" />{text('Outlook for the next 14 days', 'আগামী ১৪ দিনের পূর্বাভাস')}</div><div className="rounded-lg border bg-secondary/50 p-4"><h3 className="text-2xl font-bold text-primary">{row.signal === 'wait' ? text('WAIT', 'অপেক্ষা করুন') : row.signal === 'sell_now' ? text('SELL NOW', 'এখনই বিক্রি করুন') : text('STEADY', 'স্থিতিশীল')}</h3><p className="mt-2 text-sm">{text('Expected change', 'সম্ভাব্য পরিবর্তন')}: {row.change_pct > 0 ? '+' : ''}{format(row.change_pct)}%</p></div><h3 className="text-lg font-medium">{text('Expected price range', 'সম্ভাব্য দামের সীমা')}</h3></>}
              {range ? <><p data-testid="forecast-range" className="font-display text-3xl font-bold text-primary sm:text-4xl">{format(range.low)} <span className="text-xl font-normal text-muted-foreground">{text('to', 'থেকে')}</span> {format(range.high)} <span className="block pt-2 text-sm font-medium text-muted-foreground">{text('BDT/kg', 'টাকা/কেজি')}</span></p>{row.method === 'ensemble' && <p className="text-sm text-muted-foreground">{text('Expected price', 'সম্ভাব্য দাম')}: {format(range.expected)} {text('BDT/kg', 'টাকা/কেজি')}</p>}</> : <p className="text-muted-foreground">{text('Correct your price to see the range.', 'দামের সীমা দেখতে সঠিক দাম লিখুন।')}</p>}
              <div className="flex gap-2 border-t pt-4 text-xs leading-relaxed text-muted-foreground"><ShieldCheck className="size-4 shrink-0" /><p>{text('Based on prices up to', 'যে তারিখ পর্যন্ত দামের ভিত্তিতে')}: {t(row.ref_date)}. {text('Estimates, not guarantees.', 'এগুলো অনুমান, নিশ্চয়তা নয়।')}</p></div>
            </div>
          </section>
          {today && isForecastStale(row.ref_date, today) && <p role="status" className="rounded-lg border bg-muted p-4 text-sm leading-relaxed">{text('Older data: these reference prices are more than 30 days old. This is a historical forecast, not a live market quote.', 'পুরোনো তথ্য: দামের এই তথ্য ৩০ দিনের বেশি পুরোনো। এটি ঐতিহাসিক পূর্বাভাস, সরাসরি বাজারদর নয়।')}</p>}
                  {!embedded && <Button variant="outline" asChild><Link to="/crop-reco">{text('Explore crop recommendations', 'ফসলের সুপারিশ দেখুন')}<ArrowUpRight /></Link></Button>}
        </div>
      </div>}
    </main>
  </div>;
}
// The routed page keeps its state in the URL, exactly as before.
function PriceAdvisor() {
  const [searchParams, setSearchParams] = useSearchParams();
  const updateSearch = (next: { crop: string; market?: string }) => {
    const params = new URLSearchParams();
    params.set('crop', next.crop);
    if (next.market) params.set('market', next.market);
    setSearchParams(params, { replace: true });
  };
  return <PriceAdvisorView crop={searchParams.get('crop') ?? undefined} market={searchParams.get('market') ?? undefined} onSelect={updateSearch} />;
}

// The same result page inside the assistant popup: state is local, the URL is untouched.
export function AssistantPriceAdvisor({ crop: initialCrop, price }: { crop?: string; price?: string }) {
  const [selection, setSelection] = useState<{ crop?: string; market?: string }>({ crop: initialCrop });
  return <PriceAdvisorView embedded crop={selection.crop} market={selection.market} initialPrice={price} onSelect={setSelection} />;
}
export default PriceAdvisor;
