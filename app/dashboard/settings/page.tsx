"use client";

import React, { useEffect, useState } from "react";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { LogOut } from "lucide-react";

interface BillingData {
  plan: "free" | "pro";
  subscription_status?: string;
}

const BRAND = "#7758f6";

const SettingPage = () => {
  const [billing, setBilling] = useState<BillingData>({
    plan: "free",
  });

  const [loadingBilling, setLoadingBilling] = useState(true);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const meRes = await fetch("/api/me", { cache: "no-store" });

        if (meRes.ok) {
          const meData = await meRes.json();
          setBilling(meData);
        }
      } catch (error) {
        console.error("Tietojen haku epäonnistui:", error);
      } finally {
        setLoadingBilling(false);
      }
    };

    fetchData();
  }, []);

  // ✅ VARMA LOGOUT: full page navigation -> server route tyhjentää cookiet
  const handleLogout = () => {
    if (isLoggingOut) return;
    if (!confirm("Haluatko varmasti kirjautua ulos?")) return;

    setIsLoggingOut(true);
    window.location.href = "/auth/logout";
  };

  const handleManageSubscription = async () => {
    const res = await fetch("/api/stripe/portal", { method: "POST" });
    const data = await res.json();
    if (data.url) window.location.href = data.url;
  };

  const handleUpgrade = async () => {
    const res = await fetch("/api/stripe/checkout", { method: "POST" });
    const data = await res.json();
    if (data.url) window.location.href = data.url;
  };

  const getStatusLabel = () => {
    if (!billing.subscription_status) return "";

    switch (billing.subscription_status) {
      case "active":
        return "Aktiivinen";
      case "past_due":
        return "Maksu epäonnistunut";
      case "canceled":
        return "Peruttu";
      default:
        return billing.subscription_status;
    }
  };

  return (
    <div className="p-6 md:p-8 space-y-8 max-w-5xl mx-auto animate-in fade-in duration-500">
      <div>
        <h1 className="text-2xl font-semibold text-white tracking-tight">
          Asetukset
        </h1>
        <p className="text-sm text-zinc-400 mt-1">
          Hallitse työtilan asetuksia, tietoturvaa ja laskutusta.
        </p>
      </div>

      {/* ORGANISAATIO */}
      <Card className="border-white/5 bg-[#0A0A0E]">
        <CardHeader>
          <CardTitle className="text-base font-medium text-white">
            Työtilan asetukset
          </CardTitle>
          <CardDescription>
            Yleiset asetukset organisaatiollesi. (Vain luku -oikeus)
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label className="text-zinc-500">Oletuskieli</Label>
              <div className="p-3 rounded-md bg-white/5 border border-white/5 text-zinc-300 text-sm">
                Suomi
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-zinc-500">Aikavyöhyke</Label>
              <div className="p-3 rounded-md bg-white/5 border border-white/5 text-zinc-300 text-sm">
                Europe/Helsinki (UTC+2 / UTC+3 kesäaika)
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* BILLING */}
      <Card className="relative overflow-hidden border-white/5 bg-gradient-to-br from-[#0A0A0E] via-[#10101a] to-[#151525]">
        {billing.plan === "pro" && (
          <div
            className="absolute -top-24 -right-24 w-64 h-64 blur-3xl rounded-full pointer-events-none"
            style={{ background: `${BRAND}40` }}
          />
        )}

        <CardHeader>
          <CardTitle className="text-base font-medium text-white flex items-center justify-between">
            <span>Tilaus & Laskutus</span>
            <span
              className="px-3 py-1 text-xs rounded-full border"
              style={{
                backgroundColor: `${BRAND}15`,
                color: BRAND,
                borderColor: `${BRAND}40`,
              }}
            >
              {billing.plan === "pro" ? "Pro" : "Free"}
            </span>
          </CardTitle>

          <CardDescription>
            Hallitse tilaustasi ja päivitä tarvittaessa
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="flex items-center justify-between bg-white/5 border border-white/5 rounded-lg p-4">
            <div>
              <p className="text-xs text-zinc-500 uppercase tracking-wide">
                Nykyinen paketti
              </p>
              <p className="text-lg font-semibold text-white mt-1 capitalize">
                {loadingBilling ? "Ladataan..." : billing.plan}
              </p>
            </div>

            {billing.plan === "pro" && (
              <div className="text-right">
                <p className="text-sm font-medium" style={{ color: BRAND }}>
                  34,99 € + alv / kk
                </p>
                <p className="text-xs text-zinc-500">{getStatusLabel()}</p>
              </div>
            )}
          </div>

          {billing.plan === "pro" ? (
            <Button
              className="w-full border border-white/10 bg-white/5 hover:bg-white/10 text-white"
              onClick={handleManageSubscription}
            >
              Hallinnoi tilausta
            </Button>
          ) : (
            <Button
              className="w-full text-white shadow-lg transition-all"
              style={{
                background: `linear-gradient(90deg, ${BRAND}, #5b3ef0)`,
                boxShadow: `0 10px 30px ${BRAND}40`,
              }}
              onClick={handleUpgrade}
            >
              Päivitä Pro-versioon
            </Button>
          )}
        </CardContent>
      </Card>

      {/* LOGOUT */}
      <Card className="border-white/5 bg-[#0A0A0E]">
        <CardContent className="p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-white font-medium">Kirjaudu ulos</p>
              <p className="text-xs text-zinc-500 mt-1">
                Lopeta istunto tältä laitteelta
              </p>
            </div>

            <Button
              type="button"
              variant="ghost"
              className="text-red-400 hover:text-red-300 hover:bg-red-500/10 transition-all"
              onClick={handleLogout}
              disabled={isLoggingOut}
            >
              <LogOut className="w-4 h-4 mr-2" />
              {isLoggingOut ? "Kirjaudutaan..." : "Ulos"}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default SettingPage;