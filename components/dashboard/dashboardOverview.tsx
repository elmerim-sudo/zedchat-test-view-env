"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import { cn } from "@/lib/utils";
import {
  CheckCircle2,
  FileText,
  Globe,
  Loader2,
  MessageSquare,
  Rocket,
  Sparkles,
  Upload,
} from "lucide-react";
import Link from "next/link";
import React, { useEffect, useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../ui/card";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { safeReadResponseJson } from "@/lib/fetch-json";
import { isActiveWorkspacePro, type WorkspaceBillingState } from "@/lib/billing-access";
import { getAllPaidPlans, type BillingPlanKey } from "@/lib/billing-plans";

interface WorkspaceSummary {
  id: string;
  name: string;
  plan: string;
  active: boolean;
}

const INCLUDED_FEATURE_KEYS = [
  "brandColors",
  "whiteLabel",
  "aiChatbot",
  "smtp",
  "outcome",
  "leadCapture",
  "websiteEmbed",
  "fastSetup",
] as const;

const DashboardOverView = () => {
  const { dictionary: d } = useDashboardI18n();
  const [data, setData] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceSummary | null>(null);
  const [billingState, setBillingState] = useState<WorkspaceBillingState>({
    plan: "free",
  });
  const [isUpgrading, setIsUpgrading] = useState(false);
  const [selectedPlan, setSelectedPlan] = useState<BillingPlanKey>("growth");

  const planDescription = (key: BillingPlanKey) => d.dashboard.plans[key].description;
  const includedFeatures = INCLUDED_FEATURE_KEYS.map((key) => {
    const item = d.dashboard.includedFeatures[key];
    return [item.title, item.subtitle] as const;
  });

  useEffect(() => {
    Promise.all([
      fetch("/api/overview"),
      fetch("/api/me", { cache: "no-store" }),
      fetch("/api/workspaces", { cache: "no-store" }),
    ])
      .then(async ([overviewRes, meRes, workspacesRes]) => {
        const overviewParsed = await safeReadResponseJson<any>(
          overviewRes,
          "/api/overview"
        );
        const meParsed = await safeReadResponseJson<WorkspaceBillingState>(
          meRes,
          "/api/me"
        );
        const workspacesParsed = await safeReadResponseJson<{ workspaces?: WorkspaceSummary[] }>(
          workspacesRes,
          "/api/workspaces"
        );
        const overviewData = overviewParsed.data;
        const meData = meParsed.data;
        const workspacesData = Array.isArray(workspacesParsed.data?.workspaces)
          ? workspacesParsed.data.workspaces
          : [];

        if (!overviewParsed.ok || !overviewData || overviewData.error) {
          const parsedMessage =
            String(
              overviewData?.message ||
                overviewData?.error ||
                d.dashboard.home.overviewUnavailable
            ) || d.dashboard.home.overviewUnavailable;
          setOverviewError(parsedMessage);
          if (process.env.NODE_ENV !== "production") {
            console.error("[OVERVIEW] Failed to load overview", {
              endpoint: "/api/overview",
              status: overviewRes.status,
              statusText: overviewRes.statusText,
              bodySnippet: overviewParsed.raw.slice(0, 500),
              message: parsedMessage,
            });
          }
          setData({
            botId: null,
            knowledge: { website: 0, upload: 0, text: 0, total: 0 },
            sections: { total: 0, list: [] },
            chats: [],
            counts: { knowledge: 0, sections: 0, conversations: 0 },
          });
        } else {
          setOverviewError(null);
          setData(overviewData);
        }
        setActiveWorkspace(workspacesData.find((w) => w?.active) || null);
        setBillingState({
          organization_id: meData?.organization_id ?? null,
          plan: meData?.plan ?? "free",
          subscription_status: meData?.subscription_status ?? null,
          current_period_end: meData?.current_period_end ?? null,
          trial_end: meData?.trial_end ?? null,
          cancel_at_period_end: meData?.cancel_at_period_end ?? false,
          can_use_pro_features:
            typeof meData?.can_use_pro_features === "boolean"
              ? meData.can_use_pro_features
              : null,
        });
        setIsLoading(false);

        if ((!meParsed.ok || !meData) && process.env.NODE_ENV !== "production") {
          console.error("[OVERVIEW] Failed to load plan", {
            endpoint: "/api/me",
            status: meParsed.status,
            raw: meParsed.raw.slice(0, 500),
          });
        }
      })
      .catch((error) => {
        const errorMessage =
          error instanceof Error ? error.message : String(error || "Unknown fetch error");
        setOverviewError(errorMessage || d.dashboard.home.fetchOverviewFailed);
        if (process.env.NODE_ENV !== "production") {
          console.error("[OVERVIEW] Failed to load overview", {
            endpoint: "/api/overview",
            status: null,
            statusText: null,
            bodySnippet: "",
            message: errorMessage,
          });
        }
        setIsLoading(false);
      });
  }, []);

  // ✅ Stripe Checkout avaus (parempi virheenkäsittely)
  const handleUpgrade = async (plan: BillingPlanKey = "growth") => {
    if (isUpgrading) return;

    try {
      setIsUpgrading(true);

      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ plan }),
      });

      const payload = await res.json().catch(() => null);

      if (res.ok && payload?.noop) {
        window.location.reload();
        return;
      }

      if (!res.ok) {
        if (res.status === 409 && payload?.use_change_plan) {
          const res2 = await fetch("/api/stripe/change-plan", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ plan }),
          });
          const p2 = await res2.json().catch(() => null);
          if (res2.ok && (p2?.ok || p2?.noop)) {
            window.location.reload();
            return;
          }
        }
        console.error("[UPGRADE ERROR] /api/stripe/checkout failed", {
          status: res.status,
          payload,
        });

        alert(
          payload?.message
            ? `${payload?.error || d.common.error}: ${payload.message}`
            : payload?.error || `${d.dashboard.home.stripeCheckoutFailed} (${res.status})`
        );
        return;
      }

      if (!payload?.url || typeof payload.url !== "string") {
        console.error("[UPGRADE ERROR] Missing checkout URL", payload);
        alert(d.dashboard.home.checkoutMissingUrl);
        return;
      }

      window.location.assign(payload.url);
    } catch (err) {
      console.error("[UPGRADE ERROR] Checkout request crashed:", err);
      alert(d.dashboard.home.checkoutFailed);
    } finally {
      setIsUpgrading(false);
    }
  };

  if (isLoading) {
    return (
      <div className="p-8 flex items-center justify-center text-zinc-500 h-96">
        <Loader2 className="w-8 h-8 animate-spin" />
      </div>
    );
  }

  if (!data) return null;
  const canUsePro = isActiveWorkspacePro(billingState);
  const knowledge = data?.knowledge ?? {
    website: 0,
    upload: 0,
    text: 0,
    total: 0,
  };
  const chats = Array.isArray(data?.chats) ? data.chats : [];
  const counts = data?.counts ?? {
    knowledge: 0,
    sections: 0,
    conversations: 0,
  };

  return (
    <div className="p-6 md:p-8 space-y-8 max-w-7xl mx-auto animate-in fade-in duration-500">
      <section>
        <Card className="border-white/5 bg-[#0A0A0E]">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-4">
              <div>
                <CardTitle className="text-xl font-semibold tracking-tight text-white">
                  {activeWorkspace?.name || d.dashboard.home.workspaceFallbackTitle}
                </CardTitle>
                <CardDescription className="mt-1 text-zinc-400">
                  {canUsePro
                    ? d.dashboard.home.proReadyDescription
                    : d.dashboard.home.freeUpgradeDescription}
                </CardDescription>
              </div>
              <Badge
                className={cn(
                  "rounded-full border px-3 py-1 text-xs",
                  canUsePro
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                    : "border-zinc-500/30 bg-zinc-500/10 text-zinc-300"
                )}
              >
                {canUsePro ? d.dashboard.badges.pro : d.dashboard.badges.free}
              </Badge>
            </div>
            {overviewError ? (
              <div className="mt-3 rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200">
                {d.dashboard.home.overviewFailedPrefix} {overviewError}
              </div>
            ) : null}
          </CardHeader>
        </Card>
      </section>

      {!canUsePro ? (
        <section>
          <Card className="border-indigo-500/25 bg-gradient-to-br from-[#121225] via-[#12121d] to-[#0e0e14]">
            <CardContent className="p-6 md:p-7">
              <div className="flex items-start gap-3.5">
                <div className="rounded-xl border border-indigo-400/30 bg-indigo-500/10 p-2.5">
                  <Rocket className="w-4 h-4 text-indigo-300" />
                </div>
                <div className="flex-1">
                  <p className="text-lg font-semibold text-white">{d.dashboard.home.upgradeTitle}</p>
                  <p className="mt-1 text-sm text-zinc-400">
                    {d.dashboard.home.upgradeSubtitle}
                  </p>
                </div>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
                {getAllPaidPlans().map((plan) => {
                  const isMostPopular = plan.key === "growth";
                  const isSelected = selectedPlan === plan.key;
                  return (
                    <div
                    key={plan.key}
                    onClick={() => setSelectedPlan(plan.key)}
                    className={`rounded-2xl border p-4 text-left transition-all ${
                      isSelected
                        ? "border-indigo-400/70 bg-indigo-500/10"
                        : "border-white/10 bg-white/[0.02] hover:border-white/20"
                    } ${isMostPopular ? "shadow-[0_0_0_1px_rgba(129,101,255,0.28),0_18px_40px_rgba(80,56,170,0.25)]" : ""}`}
                  >
                      <div className="mb-3 flex items-start justify-between gap-3">
                        <p className="text-base font-semibold text-white">
                          {d.dashboard.plans[plan.key].label}
                        </p>
                        {isMostPopular ? (
                          <span className="rounded-full border border-indigo-400/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-200">
                            {d.dashboard.home.mostPopular}
                          </span>
                        ) : null}
                      </div>
                      <p className="text-2xl font-semibold text-white">{plan.priceEur} EUR</p>
                      <p className="text-xs text-zinc-400">{d.dashboard.home.vatPerMonth}</p>
                      <p className="mt-2 text-sm text-zinc-200">
                        {plan.monthlyMessageLimit.toLocaleString()} {d.dashboard.home.messagesPerMonth}
                      </p>
                      <p className="mt-2 min-h-10 text-xs text-zinc-400">{planDescription(plan.key)}</p>
                      <Button
                        type="button"
                        onClick={() => void handleUpgrade(plan.key)}
                        disabled={isUpgrading}
                        className="mt-3 h-9 w-full bg-indigo-600 hover:bg-indigo-500 text-white"
                      >
                        {isUpgrading && selectedPlan === plan.key ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin mr-2" />
                            {d.common.redirecting}
                          </>
                        ) : (
                          d.dashboard.home.choosePlan.replace("{plan}", d.dashboard.plans[plan.key].label)
                        )}
                      </Button>
                    </div>
                  );
                })}
              </div>

              <div className="mt-5 rounded-2xl border border-white/10 bg-white/[0.02] p-4">
                <p className="text-sm font-semibold text-white">{d.dashboard.home.includedTitle}</p>
                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {includedFeatures.map(([title, subtitle]) => (
                    <div
                      key={title}
                      className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2"
                    >
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-indigo-300" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-white">{title}</p>
                        <p className="truncate text-[11px] text-zinc-400">{subtitle}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <p className="mt-4 text-xs text-zinc-400">
                {d.dashboard.home.contactHigherVolume}
              </p>
            </CardContent>
          </Card>
        </section>
      ) : null}

      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="border-white/5 bg-[#0A0A0E]">
          <CardContent className="p-4">
            <p className="text-xs text-zinc-500">{d.dashboard.home.statKnowledgeItems}</p>
            <p className="mt-2 text-2xl font-semibold text-white">{counts.knowledge || 0}</p>
          </CardContent>
        </Card>
        <Card className="border-white/5 bg-[#0A0A0E]">
          <CardContent className="p-4">
            <p className="text-xs text-zinc-500">{d.dashboard.home.statTopics}</p>
            <p className="mt-2 text-2xl font-semibold text-white">{counts.sections || 0}</p>
          </CardContent>
        </Card>
        <Card className="border-white/5 bg-[#0A0A0E]">
          <CardContent className="p-4">
            <p className="text-xs text-zinc-500">{d.dashboard.home.statConversations}</p>
            <p className="mt-2 text-2xl font-semibold text-white">
              {counts.conversations || 0}
            </p>
          </CardContent>
        </Card>
      </section>

      <Card className="border-white/5 bg-[#0A0A0E]">
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <CardTitle className="text-base font-medium text-white">
            {d.dashboard.home.knowledgeBaseTitle}
          </CardTitle>
          <Button
            variant="outline"
            size="sm"
            className="h-8 text-xs border-white/10 bg-transparent text-zinc-400 hover:text-white hover:bg-white/12"
            asChild
          >
            <Link href="/dashboard/knowledge">{d.dashboard.home.manageSources}</Link>
          </Button>
        </CardHeader>

        <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-3 rounded-lg bg-white/2 border border-white/5">
            <div className="flex items-center gap-2 mb-1">
              <Globe className="w-4 h-4 text-blue-400" />
              <span className="text-xs text-zinc-500 font-medium">{d.dashboard.home.pages}</span>
            </div>
            <span className="text-2xl font-semibold text-white">{knowledge.website || 0}</span>
          </div>

          <div className="p-3 rounded-lg bg-white/2 border border-white/5">
            <div className="flex items-center gap-2 mb-1">
              <FileText className="w-4 h-4 text-purple-400" />
              <span className="text-xs text-zinc-500 font-medium">{d.dashboard.home.manualTexts}</span>
            </div>
            <span className="text-2xl font-semibold text-white">{knowledge.text || 0}</span>
          </div>

          <div className="p-3 rounded-lg bg-white/2 border border-white/5">
            <div className="flex items-center gap-2 mb-1">
              <Upload className="w-4 h-4 text-emerald-400" />
              <span className="text-xs text-zinc-500 font-medium">{d.dashboard.home.uploads}</span>
            </div>
            <span className="text-2xl font-semibold text-white">{knowledge.upload || 0}</span>
          </div>
        </CardContent>
      </Card>

      {canUsePro && chats.length > 0 ? (
        <Card className="border-white/5 bg-[#0A0A0E]">
          <CardHeader className="pb-2">
            <CardTitle className="text-base font-medium text-white flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-zinc-400" />
              {d.dashboard.home.recentConversations}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="space-y-2">
              {chats.slice(0, 3).map((chat: any, index: number) => (
                <div
                  key={`${chat.title}-${index}`}
                  className="rounded-lg border border-white/5 bg-white/[0.02] px-3 py-2"
                >
                  <p className="text-xs font-medium text-white truncate">{chat.title}</p>
                  <p className="mt-1 text-[11px] text-zinc-500 line-clamp-2">{chat.snippet}</p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
};

export default DashboardOverView;