"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { DashboardLocale } from "@/lib/i18n/config";
import { Loader2 } from "lucide-react";
import { useState } from "react";

export function DashboardLanguageCard() {
  const { locale, dictionary, setLocale } = useDashboardI18n();
  const [pending, setPending] = useState(false);
  const [msg, setMsg] = useState<"ok" | "err" | null>(null);

  const pick = async (next: DashboardLocale) => {
    if (next === locale) return;
    setPending(true);
    setMsg(null);
    try {
      await setLocale(next);
      setMsg("ok");
    } catch {
      setMsg("err");
    } finally {
      setPending(false);
    }
  };

  const s = dictionary.settings.language;

  return (
    <Card className="border-white/5 bg-[#0A0A0E]">
      <CardHeader>
        <CardTitle className="text-base font-medium text-white">{s.title}</CardTitle>
        <CardDescription>{s.subtitle}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => void pick("en")}
            className={cn(
              "inline-flex items-center justify-center rounded-lg border px-4 py-2 text-sm font-medium transition-colors",
              locale === "en"
                ? "border-[#7a5bf8] bg-[#7a5bf8]/15 text-white"
                : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
            )}
          >
            {s.english}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => void pick("fi")}
            className={cn(
              "inline-flex items-center justify-center rounded-lg border px-4 py-2 text-sm font-medium transition-colors",
              locale === "fi"
                ? "border-[#7a5bf8] bg-[#7a5bf8]/15 text-white"
                : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
            )}
          >
            {s.finnish}
          </button>
        </div>
        {pending ? (
          <p className="flex items-center gap-2 text-xs text-zinc-400">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {dictionary.common.loading}
          </p>
        ) : null}
        {msg === "ok" ? (
          <p className="text-xs text-emerald-400">{s.updated}</p>
        ) : null}
        {msg === "err" ? (
          <p className="text-xs text-red-400">{s.updateFailed}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}
