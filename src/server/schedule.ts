import type { DeliverySlot, Language } from './types.js';

export function toIsoDate(d: Date): string {
  // Format in IST (Asia/Kolkata) so midnight boundaries match Dellivery ops
  const ist = new Date(d.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

export function addDays(base: Date, days: number): Date {
  const next = new Date(base.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

export function isSunday(date: Date): boolean {
  const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
  return ist.getUTCDay() === 0;
}

export interface ValidatedDate {
  date: string;
  dayOffset: number;
  adjustedFromSunday: boolean;
  outOfWindow: boolean;
}

/**
 * Dellivery rule: re-attempts allowed today to +3 days ahead, NO Sundays.
 * If the requested day falls on a Sunday, shift forward to Monday when still in window.
 */
export function resolveDeliveryDate(dayOffset: number, now: Date = new Date()): ValidatedDate {
  const clampedOffset = Math.max(0, Math.min(3, Math.round(dayOffset)));
  const outOfWindow = dayOffset < 0 || dayOffset > 3;
  let target = addDays(now, clampedOffset);
  let adjusted = false;
  if (isSunday(target)) {
    target = addDays(target, 1);
    adjusted = true;
  }
  const actualOffset = Math.round((Date.parse(toIsoDate(target)) - Date.parse(toIsoDate(now))) / 86_400_000);
  return {
    date: toIsoDate(target),
    dayOffset: Math.min(3, Math.max(0, actualOffset)),
    adjustedFromSunday: adjusted,
    outOfWindow,
  };
}

export function formatSlot(slot: DeliverySlot, lang: Language): string {
  const map: Record<Language, Record<DeliverySlot, string>> = {
    en: {
      morning: 'morning (9 AM – 1 PM)',
      afternoon: 'afternoon (1 PM – 5 PM)',
      evening: 'evening (5 PM – 9 PM)',
    },
    hinglish: {
      morning: 'subah (9 AM – 1 PM)',
      afternoon: 'dopahar (1 PM – 5 PM)',
      evening: 'shaam (5 PM – 9 PM)',
    },
    hi: {
      morning: 'सुबह (9 AM – 1 PM)',
      afternoon: 'दोपहर (1 PM – 5 PM)',
      evening: 'शाम (5 PM – 9 PM)',
    },
    ta: {
      morning: 'காலை (9 AM – 1 PM)',
      afternoon: 'மதியம் (1 PM – 5 PM)',
      evening: 'மாலை (5 PM – 9 PM)',
    },
  };
  return map[lang][slot];
}

export function formatDayLabel(dayOffset: number, dateIso: string, lang: Language): string {
  const labels: Record<Language, Record<number, string>> = {
    en: { 0: 'today', 1: 'tomorrow', 2: 'day after tomorrow', 3: 'in 3 days' },
    hinglish: { 0: 'aaj', 1: 'kal', 2: 'parso', 3: '3 din baad' },
    hi: { 0: 'आज', 1: 'कल', 2: 'परसों', 3: '3 दिन बाद' },
    ta: { 0: 'இன்று', 1: 'நாளை', 2: 'நாளை மறுநாள்', 3: '3 நாட்களில்' },
  };
  const label = labels[lang][dayOffset] || dateIso;
  return `${label} (${dateIso})`;
}
