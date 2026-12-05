import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Languages } from 'lucide-react';
import { translate, type Language } from '../lib/language';
const LanguageContext = createContext<{ language: Language; setLanguage: (language: Language) => void }>({ language: 'en', setLanguage: () => {} });
export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>('en');
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  return <LanguageContext.Provider value={{ language, setLanguage }}>{children}</LanguageContext.Provider>;
}
export function useLanguage() {
  const context = useContext(LanguageContext);
  return { ...context, t: (value: string | number | null | undefined) => translate(value, context.language) };
}
export function LanguageSelect() {
  const { language, setLanguage } = useLanguage();
  return <label className="inline-flex shrink-0 items-center gap-2 rounded-md border bg-background px-2.5 py-2 text-sm"><Languages className="size-4 text-primary" /><select aria-label="Language / ভাষা" value={language} onChange={e => setLanguage(e.target.value === 'bn' ? 'bn' : 'en')} className="bg-transparent font-medium outline-none"><option value="en">English</option><option value="bn">বাংলা</option></select></label>;
}
