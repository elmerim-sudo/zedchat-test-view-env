"use client";

import { getDictionary } from "@/lib/i18n/get-dictionary";
import type { DashboardDictionary } from "@/lib/i18n/types";
import type { DashboardLocale } from "@/lib/i18n/config";
import { LOCALE_COOKIE } from "@/lib/i18n/config";
import { useRouter } from "next/navigation";
import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";

type Ctx = {
  locale: DashboardLocale;
  dictionary: DashboardDictionary;
  setLocale: (next: DashboardLocale) => Promise<void>;
};

const DashboardI18nContext = createContext<Ctx | null>(null);

export function DashboardI18nProvider({
  children,
  initialLocale,
}: {
  children: React.ReactNode;
  initialLocale: DashboardLocale;
}) {
  const router = useRouter();
  // Lazy initializers: dictionary must match server `getDictionary(locale)` without
  // passing the full dict through the RSC wire (serialization can drift vs SSR HTML).
  const [locale, setLocaleState] = useState(() => initialLocale);
  const [dictionary, setDictionary] = useState(() =>
    getDictionary(initialLocale)
  );

  const setLocale = useCallback(
    async (next: DashboardLocale) => {
      const res = await fetch("/api/settings/locale", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ locale: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data?.error === "string" ? data.error : "Locale update failed"
        );
      }
      setLocaleState(next);
      setDictionary(getDictionary(next));
      if (typeof document !== "undefined") {
        document.cookie = `${LOCALE_COOKIE}=${next}; path=/; max-age=31536000; SameSite=Lax`;
      }
      router.refresh();
    },
    [router]
  );

  const value = useMemo(
    () => ({ locale, dictionary, setLocale }),
    [locale, dictionary, setLocale]
  );

  return (
    <DashboardI18nContext.Provider value={value}>
      {children}
    </DashboardI18nContext.Provider>
  );
}

export function useDashboardI18n(): Ctx {
  const ctx = useContext(DashboardI18nContext);
  if (!ctx) {
    throw new Error("useDashboardI18n must be used within DashboardI18nProvider");
  }
  return ctx;
}
