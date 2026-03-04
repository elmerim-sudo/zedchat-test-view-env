"use client";

import {
  type LucideIcon,
  GemIcon,
  BotIcon,
  BadgePercentIcon,
  ShieldCheckIcon,
  InfinityIcon,
  WalletIcon,
  PaletteIcon,
  PlugIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import React, { useState } from "react";

interface Feature {
  icon: LucideIcon;
  label: string;
  description: string;
}

interface PremiumFeatureOverlayProps {
  children: React.ReactNode;
}

const features: Feature[] = [
  {
    icon: InfinityIcon,
    label: "Rajattomat viestit",
    description:
      "Ei viestikattoa – chat voi palvella asiakkaitasi niin paljon kuin tarve vaatii.",
  },
  {
    icon: WalletIcon,
    label: "Kaikki kulut sisältyy hintaan",
    description:
      "Ei piilokuluja tai lisämaksuja – maksat vain kuukausihinnan (+ alv).",
  },
  {
    icon: PaletteIcon,
    label: "Widgetin mukautus",
    description: "Muokkaa värit, tyyli ja ulkoasu vastaamaan brändiäsi.",
  },
  {
    icon: PlugIcon,
    label: "Helppo käyttöönotto",
    description:
      "Asennus onnistuu nopeasti valmiilla upotuskoodilla verkkosivuille.",
  },
];

// ✅ UUSI HINNOITTELU: 34,99€ -> 29,99€ (alennus ~14,3%)
const PRICE_WAS = "34,99 €";
const PRICE_NOW = "29,99 €";
const DISCOUNT_LABEL = "-14%"; // (34,99 -> 29,99 = ~14,3%)

export const PremiumFeatureOverlay = ({
  children,
}: PremiumFeatureOverlayProps) => {
  const [isLoading, setIsLoading] = useState(false);

  const handleUpgrade = async () => {
    try {
      setIsLoading(true);

      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
      });

      const data = await res.json();

      if (data.url) {
        window.location.href = data.url;
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-black">
      {/* BLUR CONTENT */}
      <div className="pointer-events-none select-none blur-[3px] opacity-40">
        {children}
      </div>

      {/* DARK OVERLAY */}
      <div className="absolute inset-0 bg-black/80 backdrop-blur-md" />

      {/* CENTER CONTENT */}
      <div className="absolute inset-0 z-40 flex items-center justify-center p-6">
        <div className="relative w-full max-w-lg">
          {/* GLOW EFFECT */}
          <div className="absolute -inset-1 rounded-2xl bg-gradient-to-r from-[#7658ef]/40 via-[#7658ef]/20 to-transparent blur-xl opacity-60" />

          <div className="relative rounded-2xl border border-white/10 bg-[#0a0a0f] p-8 shadow-2xl">
            {/* TOP BADGE */}
            <div className="flex items-center justify-center mb-5">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#7658ef]/35 bg-[#7658ef]/10 px-3 py-1.5">
                <BadgePercentIcon className="h-4 w-4 text-[#7658ef]" />
                <span className="text-xs font-medium text-[#c9c1ff]">
                  Asiakaspalvelua älykkäästi {DISCOUNT_LABEL}
                </span>
              </div>
            </div>

            {/* ICON */}
            <div className="flex items-center justify-center mb-6">
              <div className="h-14 w-14 rounded-full bg-[#7658ef]/20 flex items-center justify-center border border-[#7658ef]/40">
                <GemIcon className="w-6 h-6 text-[#7658ef]" />
              </div>
            </div>

            {/* TITLE */}
            <h2 className="text-2xl font-semibold text-white text-center mb-2">
              ZedChat Pro
            </h2>

            <p className="text-sm text-zinc-400 text-center mb-6">
              Kaikki tärkeimmät AI-ominaisuudet yhdessä selkeässä paketissa
            </p>

            {/* TRIAL STRIP */}
            <div className="mb-7">
              <div className="rounded-xl border border-[#7658ef]/35 bg-[#12121a] px-5 py-4">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 h-9 w-9 rounded-lg bg-[#7658ef]/15 border border-[#7658ef]/30 flex items-center justify-center shrink-0">
                    <ShieldCheckIcon className="h-4 w-4 text-[#7658ef]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-white">
                      7 päivän ilmainen kokeilu
                    </p>
                    <p className="text-xs text-zinc-400 mt-1 leading-relaxed">
                      Ei veloitusta ennen kokeilun päättymistä. Peruuta milloin
                      tahansa – ei sitoutumista.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* PRICE BLOCK */}
            <div className="relative mb-8">
              <div className="absolute inset-0 rounded-xl bg-gradient-to-r from-[#7658ef]/20 via-[#7658ef]/10 to-transparent blur-lg opacity-60" />

              <div className="relative rounded-xl border border-[#7658ef]/40 bg-[#12121a] px-6 py-5 text-center">
                <p className="text-xs uppercase tracking-wider text-zinc-400 mb-3">
                  Hinnoittelu
                </p>

                <div className="flex items-center justify-center gap-3 mb-2">
                  <span className="text-sm text-zinc-500 line-through">
                    {PRICE_WAS}
                  </span>
                  <span className="text-xs font-semibold text-[#0a0a0f] bg-[#c9c1ff] rounded-full px-2 py-1">
                    {DISCOUNT_LABEL}
                  </span>
                </div>

                <div className="flex items-end justify-center gap-2">
                  <span className="text-4xl font-semibold text-white">
                    {PRICE_NOW}
                  </span>
                  <span className="text-sm text-zinc-400 mb-1">/ kk + alv</span>
                </div>

                <div className="mt-3 flex items-center justify-center gap-2">
                  <BotIcon className="h-4 w-4 text-[#7658ef]" />
                  <p className="text-xs text-zinc-400">
                    Pysyvästi edullinen: tilaus jatkuu tällä hinnalla
                  </p>
                </div>
              </div>
            </div>

            {/* FEATURES */}
            <div className="space-y-5 mb-8">
              {features.map((feature) => (
                <div key={feature.label} className="flex gap-4 items-start">
                  <div className="h-9 w-9 rounded-lg bg-[#7658ef]/15 border border-[#7658ef]/30 flex items-center justify-center shrink-0">
                    <feature.icon className="w-4 h-4 text-[#7658ef]" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-white">
                      {feature.label}
                    </p>
                    <p className="text-xs text-zinc-400">
                      {feature.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* CTA */}
            <Button
              onClick={handleUpgrade}
              disabled={isLoading}
              className="w-full bg-[#7658ef] hover:bg-[#6a4de0] text-white text-sm font-medium h-11"
            >
              {isLoading ? "Ohjataan..." : "Tilaa ZedChat Pro"}
            </Button>

            <p className="mt-3 text-center text-xs text-zinc-500">
              Peruuta milloin tahansa • Ei sitoutumista
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};