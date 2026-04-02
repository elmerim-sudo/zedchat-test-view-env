import type { DashboardLocale } from "./config";
import { DEFAULT_LOCALE, isDashboardLocale } from "./config";
import { dictionaryEn } from "./dictionaries/en";
import { dictionaryFi } from "./dictionaries/fi";
import type { DashboardDictionary } from "./types";

const MAP: Record<DashboardLocale, DashboardDictionary> = {
  en: dictionaryEn,
  fi: dictionaryFi,
};

export function getDictionary(locale: unknown): DashboardDictionary {
  const key = isDashboardLocale(locale) ? locale : DEFAULT_LOCALE;
  return MAP[key];
}
