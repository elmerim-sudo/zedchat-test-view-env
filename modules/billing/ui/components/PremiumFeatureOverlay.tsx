"use client";

import {
  type LucideIcon,
  BotIcon,
  GemIcon,
  PaletteIcon,
  PlugIcon,
  BookOpenIcon,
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
    icon: BotIcon,
    label: "AI-chatbot automaatio",
    description: "Älykäs asiakaspalvelu 24/7 ilman manuaalista työtä",
  },
  {
    icon: BookOpenIcon,
    label: "Älykäs tietopankki",
    description: "Kouluta botti omalla sisällölläsi ja dokumenteillasi",
  },
  {
    icon: PaletteIcon,
    label: "Widgetin täysi mukautus",
    description: "Värit, tekstit ja brändi täysin hallinnassasi",
  },
  {
    icon: PlugIcon,
    label: "Helppo widget-asennus",
    description: "Yksi skripti – toimii kaikilla sivustoilla",
  },
];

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

            {/* ICON */}
            <div className="flex items-center justify-center mb-6">
              <div className="h-14 w-14 rounded-full bg-[#7658ef]/20 flex items-center justify-center border border-[#7658ef]/40">
                <GemIcon className="w-6 h-6 text-[#7658ef]" />
              </div>
            </div>

            {/* TITLE */}
            <h2 className="text-2xl font-semibold text-white text-center mb-2">
              Premium-ominaisuus
            </h2>

            <p className="text-sm text-zinc-400 text-center mb-8">
              Tämä toiminto vaatii{" "}
              <span className="text-[#7658ef] font-medium">
                Pro-tilauksen
              </span>
            </p>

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

            {/* PRICE BLOCK */}
            <div className="relative mb-8">

              {/* Glow taustalle */}
              <div className="absolute inset-0 rounded-xl bg-gradient-to-r from-[#7658ef]/20 via-[#7658ef]/10 to-transparent blur-lg opacity-60" />

              <div className="relative rounded-xl border border-[#7658ef]/40 bg-[#12121a] px-6 py-5 text-center">

                <p className="text-xs uppercase tracking-wider text-zinc-400 mb-2">
                  Pro-tilaus
                </p>

                <div className="flex items-end justify-center gap-1">
                  <span className="text-4xl font-semibold text-white">
                    34,99€
                  </span>
                  <span className="text-sm text-zinc-400 mb-1">
                    + alv / kk
                  </span>
                </div>

                <p className="text-xs text-zinc-500 mt-2">
                  Täysi pääsy kaikkiin premium-ominaisuuksiin
                </p>

              </div>
            </div>

            {/* CTA */}
            <Button
              onClick={handleUpgrade}
              disabled={isLoading}
              className="w-full bg-[#7658ef] hover:bg-[#6a4de0] text-white text-sm font-medium h-11"
            >
              {isLoading ? "Ohjataan..." : "Päivitä Pro-versioon"}
            </Button>

          </div>
        </div>
      </div>
    </div>
  );
};
