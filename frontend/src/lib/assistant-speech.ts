import type { Language } from './language';

export const assistantGreeting = {
  bn: 'স্বাগতম! আমি বিপণির সহচরী। আপনি কোন সেবাটি নিতে চান?',
  en: 'Welcome! I am Biponi’s Shohochori. Which service would you like?',
};
export const clearSpeechSettings = { pitch: 1, rate: 1, volume: 1 };

export function chooseClearVoice<T extends { lang: string; name: string; default?: boolean }>(voices: T[], language: Language): T | undefined {
  const matches = voices.filter(v => v.lang.toLowerCase().startsWith(language));
  return [...matches].sort((a,b) => {
    const score = (v: T) => (/natural|neural|enhanced|google/i.test(v.name) ? 10 : 0) + (v.lang.toLowerCase() === (language === 'bn' ? 'bn-bd' : 'en-gb') ? 2 : 0);
    return score(b) - score(a);
  })[0];
}