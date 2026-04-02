"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import {
  CheckCircle2,
  GemIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { isActiveWorkspacePro, type WorkspaceBillingState } from "@/lib/billing-access";
import { getAllPaidPlans, type BillingPlanKey } from "@/lib/billing-plans";
import { logBillingTrace } from "@/lib/billing-trace";
import { safeReadResponseJson } from "@/lib/fetch-json";
import React, { useEffect, useRef, useState } from "react";

interface PremiumFeatureOverlayProps {
  children: React.ReactNode;
  debugContext?: {
    source: string;
    billingFromParent?: WorkspaceBillingState;
    canUseProFromParent?: boolean;
  };
}

const OVERLAY_INCLUDED_KEYS = [
  "brandColors",
  "whiteLabel",
  "aiChatbot",
  "smtp",
  "outcome",
  "leadCapture",
  "websiteEmbed",
  "fastSetup",
] as const;

export const PremiumFeatureOverlay = ({
  children,
  debugContext,
}: PremiumFeatureOverlayProps) => {
  const { dictionary: d } = useDashboardI18n();
  const [isLoading, setIsLoading] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<BillingPlanKey>("growth");
  const includedFeatures = OVERLAY_INCLUDED_KEYS.map((key) => ({
    title: d.dashboard.premiumOverlay.overlayIncluded[key].title,
    subtitle: d.dashboard.premiumOverlay.overlayIncluded[key].subtitle,
  }));
  const debugFetchInFlightRef = useRef(false);
  const lastDebugKeyRef = useRef<string>("");
  const lastDebugAtRef = useRef(0);

  const handleUpgrade = async (planOverride?: BillingPlanKey) => {
    try {
      setIsLoading(true);
      const checkoutPlan = planOverride ?? selectedPlan;

      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ plan: checkoutPlan }),
      });
      const parsed = await safeReadResponseJson<{
        url?: string;
        error?: string;
        noop?: boolean;
        use_change_plan?: boolean;
      }>(res, "/api/stripe/checkout");

      if (parsed.ok && parsed.data?.noop) {
        window.location.reload();
        return;
      }

      if (parsed.ok && parsed.data?.url) {
        window.location.href = parsed.data.url;
        return;
      }

      if (parsed.status === 409 && parsed.data?.use_change_plan) {
        const res2 = await fetch("/api/stripe/change-plan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ plan: checkoutPlan }),
        });
        const p2 = await safeReadResponseJson<{ ok?: boolean; noop?: boolean }>(
          res2,
          "/api/stripe/change-plan"
        );
        if (p2.ok && (p2.data?.ok || p2.data?.noop)) {
          window.location.reload();
          return;
        }
      }

      if (process.env.NODE_ENV !== "production") {
        console.error("[PREMIUM OVERLAY] Checkout request failed", {
          endpoint: "/api/stripe/checkout",
          status: parsed.status,
          reason: parsed.reason,
          raw: parsed.raw.slice(0, 500),
        });
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    const debugKey = [
      debugContext?.source || "unknown",
      debugContext?.billingFromParent?.organization_id || "null",
      String(debugContext?.canUseProFromParent ?? "null"),
      debugContext?.billingFromParent?.plan || "null",
      debugContext?.billingFromParent?.subscription_status || "null",
      String(debugContext?.billingFromParent?.can_use_pro_features ?? "null"),
    ].join("|");

    const logOverlayState = async () => {
      if (process.env.NODE_ENV === "production") return;
      const now = Date.now();
      if (debugFetchInFlightRef.current) return;
      if (
        debugKey === lastDebugKeyRef.current &&
        now - lastDebugAtRef.current < 5000
      ) {
        return;
      }
      debugFetchInFlightRef.current = true;
      lastDebugKeyRef.current = debugKey;
      lastDebugAtRef.current = now;

      const [meRes, workspacesRes] = await Promise.all([
        fetch("/api/me", { cache: "no-store" }),
        fetch("/api/workspaces", { cache: "no-store" }),
      ]);
      const [meParsed, workspacesParsed] = await Promise.all([
        safeReadResponseJson<any>(meRes, "/api/me"),
        safeReadResponseJson<any>(workspacesRes, "/api/workspaces"),
      ]);

      const workspaces = Array.isArray(workspacesParsed.data?.workspaces)
        ? workspacesParsed.data.workspaces
        : [];
      const activeWorkspaceFromUI =
        workspaces.find((w: any) => w?.active)?.id ?? null;
      const apiBilling = {
        organization_id: meParsed.data?.organization_id ?? null,
        billing_row_organization_id: meParsed.data?.billing_row_organization_id ?? null,
        plan: meParsed.data?.plan ?? null,
        subscription_status: meParsed.data?.subscription_status ?? null,
        cancel_at_period_end: meParsed.data?.cancel_at_period_end ?? null,
        current_period_end: meParsed.data?.current_period_end ?? null,
        trial_end: meParsed.data?.trial_end ?? null,
        can_use_pro_features: meParsed.data?.can_use_pro_features ?? null,
      };
      const canUseProFromApi = isActiveWorkspacePro(apiBilling);

      logBillingTrace("overlay", {
        activeOrganizationIdUI: activeWorkspaceFromUI,
        checkoutOrganizationId: null,
        webhookUpdatedOrganizationId: null,
        apiMeOrganizationId: apiBilling.organization_id,
        apiWorkspacesActiveOrganizationId: activeWorkspaceFromUI,
        can_use_pro_features: apiBilling.can_use_pro_features,
        overlayVisible: true,
        source: debugContext?.source || "unknown",
        parentCanUsePro: debugContext?.canUseProFromParent ?? null,
        canUseProComputedFromApi: canUseProFromApi,
        mismatch_ui_vs_api_org:
          activeWorkspaceFromUI &&
          apiBilling.organization_id &&
          activeWorkspaceFromUI !== apiBilling.organization_id,
      });
      debugFetchInFlightRef.current = false;
    };

    logOverlayState().catch((error) => {
      if (process.env.NODE_ENV !== "production") {
        console.error("[PREMIUM OVERLAY DEBUG] Failed to gather debug state", error);
      }
      debugFetchInFlightRef.current = false;
    });
  }, [
    debugContext?.source,
    debugContext?.canUseProFromParent,
    debugContext?.billingFromParent?.organization_id,
    debugContext?.billingFromParent?.plan,
    debugContext?.billingFromParent?.subscription_status,
    debugContext?.billingFromParent?.can_use_pro_features,
  ]);

  return (
    <div className="relative min-h-screen bg-black">
      {/* BLUR CONTENT */}
      <div className="pointer-events-none select-none blur-[3px] opacity-40">
        {children}
      </div>

      {/* DARK OVERLAY */}
      <div className="absolute inset-0 bg-black/80 backdrop-blur-md" />

      {/* OVERLAY CONTENT */}
      <div className="absolute inset-0 z-40 overflow-y-auto">
        <div className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-6 lg:px-8 md:py-10">
          <div className="relative mx-auto w-full max-w-6xl">
            <div className="absolute -inset-0.5 rounded-2xl bg-[#7658ef]/20 blur-2xl opacity-60" />

            <div className="relative rounded-2xl border border-white/10 bg-[#0b0b10] px-5 py-7 shadow-[0_24px_60px_rgba(0,0,0,0.55)] sm:px-7 sm:py-8 lg:px-8 lg:py-9">
            <div className="mb-6 flex items-center justify-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full border border-[#7658ef]/35 bg-[#7658ef]/15">
                <GemIcon className="w-6 h-6 text-[#7658ef]" />
              </div>
            </div>

            <h2 className="mb-2 text-center text-2xl font-semibold tracking-tight text-white sm:text-3xl">
              {d.dashboard.premiumOverlay.title}
            </h2>

            <p className="mb-8 text-center text-sm text-zinc-400 sm:text-base">
              {d.dashboard.premiumOverlay.subtitle}
            </p>

            <div className="mb-8 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-3">
              {getAllPaidPlans().map((plan) => {
                const isSelected = selectedPlan === plan.key;
                const isRecommended = plan.key === "growth";
                return (
                  <div
                    key={plan.key}
                    onClick={() => setSelectedPlan(plan.key)}
                    className={`flex h-full min-h-[288px] flex-col rounded-2xl border p-5 text-left transition-all ${
                      isSelected
                        ? "border-[#8a72ff] bg-gradient-to-b from-[#1a1430] to-[#12121a]"
                        : "border-white/10 bg-[#12121a] hover:border-white/20"
                    } ${
                      isRecommended
                        ? "shadow-[0_0_0_1px_rgba(138,114,255,0.2),0_20px_50px_rgba(90,60,180,0.28)]"
                        : ""
                    }`}
                  >
                    <div className="mb-4 flex min-h-10 items-start justify-between gap-3">
                      <p className="text-base font-semibold text-white">
                        {d.dashboard.plans[plan.key].label}
                      </p>
                      {isRecommended ? (
                        <span className="rounded-full border border-[#8a72ff]/50 bg-[#8a72ff]/15 px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wide text-[#c7bbff]">
                          {d.dashboard.premiumOverlay.mostPopular}
                        </span>
                      ) : null}
                    </div>

                    <p className="text-3xl font-semibold leading-none text-white">{plan.priceEur} EUR</p>
                    <p className="mt-1 text-xs text-zinc-400">{d.dashboard.premiumOverlay.vatPerMonth}</p>

                    <div className="mt-4 rounded-xl border border-white/10 bg-black/25 px-3 py-2.5">
                      <p className="text-sm font-medium text-white">
                        {plan.monthlyMessageLimit.toLocaleString()}{" "}
                        {d.dashboard.premiumOverlay.messagesPerMonth}
                      </p>
                    </div>

                    <p className="mt-4 min-h-12 text-xs leading-relaxed text-zinc-300">
                      {d.dashboard.premiumOverlay.overlayPlanDesc[plan.key]}
                    </p>

                    <Button
                      type="button"
                      onClick={() => {
                        setSelectedPlan(plan.key);
                        void handleUpgrade(plan.key);
                      }}
                      disabled={isLoading}
                      className={`mt-auto h-10 w-full text-sm font-medium text-white ${
                        isRecommended
                          ? "bg-[#7b60ff] hover:bg-[#6f53f0]"
                          : "bg-[#5c48b8] hover:bg-[#523fa7]"
                      }`}
                    >
                      {isLoading && selectedPlan === plan.key
                        ? d.common.redirecting
                        : d.dashboard.premiumOverlay.choosePlan.replace(
                            "{plan}",
                            d.dashboard.plans[plan.key].label
                          )}
                    </Button>
                  </div>
                );
              })}
            </div>

            <div className="rounded-2xl border border-white/10 bg-gradient-to-b from-[#141320] to-[#0f0f17] p-5 sm:p-6">
              <p className="text-lg font-semibold text-white">
                {d.dashboard.premiumOverlay.includedTitle}
              </p>
              <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                {includedFeatures.map((feature) => (
                  <div
                    key={feature.title}
                    className="flex min-h-[64px] items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-[#9d88ff]" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-white">{feature.title}</p>
                      <p className="truncate text-xs text-zinc-400">{feature.subtitle}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <p className="mt-3 text-center text-xs text-zinc-500">
              {d.dashboard.premiumOverlay.contactVolume}
            </p>
          </div>
        </div>
      </div>
      </div>
    </div>
  );
};