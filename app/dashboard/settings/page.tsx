"use client";

import { DashboardLanguageCard } from "@/components/dashboard/settings/dashboard-language-card";
import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import React, { useEffect, useRef, useState } from "react";
import { safeReadResponseJson } from "@/lib/fetch-json";
import { isActiveWorkspacePro } from "@/lib/billing-access";
import {
  getAllPaidPlans,
  getMonthlyMessageLimitForPlan,
  getPlanDisplayName,
  normalizePlanKey,
  type BillingPlanKey,
} from "@/lib/billing-plans";
import { logBillingTrace } from "@/lib/billing-trace";
import { ZEDCHAT_WORKSPACES_REFRESH_EVENT } from "@/lib/workspace-events";
import {
  buildOutcomeRecommendations,
  type OutcomeRecommendation,
} from "@/lib/outcome-recommendations";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { isValidEmailBasic } from "@/lib/email-basic";
import { OUTCOME_CTA_DEFAULTS } from "@/lib/outcome-cta-defaults";
import { outcomeSourceWarningCopy } from "@/lib/outcome-source-guidance";
import { outcomeStatusBadgeClass, readinessLabelHint } from "@/lib/outcome-source-readiness";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { CheckCircle2, ChevronDown, CreditCard, Loader2, LogOut, Sparkles, Trash2 } from "lucide-react";

interface BillingData {
  organization_id?: string | null;
  billing_row_organization_id?: string | null;
  stripe_customer_id?: string | null;
  stripe_subscription_id?: string | null;
  scheduled_plan?: string | null;
  scheduled_plan_effective_at?: string | null;
  dashboard_locale?: string | null;
  plan: "free" | "pro" | string;
  subscription_status?: string;
  current_period_end?: string | null;
  trial_end?: string | null;
  cancel_at_period_end?: boolean;
  can_use_pro_features?: boolean;
  monthly_message_limit?: number;
  monthly_messages_used?: number;
  monthly_messages_remaining?: number;
  monthly_messages_usage_percent?: number;
  monthly_messages_over_limit?: boolean;
  active_stripe_subscriptions_count?: number | null;
  has_duplicate_active_subscriptions?: boolean;
}

interface WorkspaceItem {
  id: string;
  name: string;
  role?: string | null;
  current_user_role?: "owner" | "admin" | "member" | null;
  is_owner_for_current_user?: boolean;
  is_admin_for_current_user?: boolean;
  plan: string;
  subscription_status?: string | null;
  current_period_end?: string | null;
  cancel_at_period_end?: boolean;
  active: boolean;
}

interface LeadListItem {
  id: string;
  email: string;
  name?: string | null;
  status: "pending" | "sent" | "failed" | string;
  created_at?: string | null;
  delivered_at?: string | null;
  delivery_error?: string | null;
}

interface OutcomeSourceState {
  mode: "product" | "booking";
  found: boolean;
  rowCount: number;
  sourceName?: string;
  errors?: string[];
}

interface OutcomeOverviewPayload {
  outcome: {
    enabled: boolean;
    mode: "none" | "lead" | "product" | "booking";
    lead_magnet?: string | null;
    lead_destination_email?: string | null;
    target_audience?: string | null;
    main_outcome?: string | null;
    cta_label?: string | null;
    cta_secondary_label?: string | null;
    cta_url?: string | null;
    health_status: string;
  };
  sources: {
    products: OutcomeSourceState;
    booking: OutcomeSourceState;
  };
  recommendation_readiness?: {
    product?: "ready" | "weak" | "missing";
    booking?: "ready" | "weak" | "missing";
  };
  retrieval_quality?: {
    readiness?: "strong" | "weak";
    relevant_source_count?: number;
    selected_chunk_count?: number;
    source_type_distribution?: Record<string, number>;
  };
  recent_cta_events: Array<{
    id: string;
    event_type: "shown" | "clicked" | string;
    cta_type: "lead" | "product" | "booking" | string;
    cta_label?: string | null;
    cta_url?: string | null;
    source_mode?: string | null;
    created_at?: string | null;
  }>;
  summary: {
    cta_shown_count: number;
    cta_clicked_count: number;
    lead_count: number;
  };
}

type MetricsRange = "7d" | "30d" | "all";

interface OutcomeMetricsPayload {
  range: MetricsRange;
  cta_shown_count: number;
  cta_clicked_count: number;
  lead_created_count: number;
  lead_sent_count: number;
  lead_failed_count: number;
  click_through_rate: number;
  lead_conversion_rate_from_cta: number;
  by_outcome_mode: Array<{
    mode: "lead" | "product" | "booking";
    shown_count: number;
    clicked_count: number;
    ctr: number;
  }>;
  by_cta_type: Array<{
    cta_type: "lead" | "product" | "booking";
    shown_count: number;
    clicked_count: number;
    ctr: number;
  }>;
  cta_variant_breakdown: Array<{
    variant: "primary" | "secondary";
    shown_count: number;
    clicked_count: number;
    ctr: number;
    lead_created_count?: number;
  }>;
  cta_variant_winner?: {
    status: "not_enough_data" | "winner";
    winnerVariant?: "primary" | "secondary";
    reason?: string;
  };
  top_cta_labels: Array<{
    label: string;
    shown_count: number;
    clicked_count: number;
    ctr: number;
  }>;
  top_performing_cta_label?: {
    label: string;
    shown_count: number;
    clicked_count: number;
    ctr: number;
  } | null;
  weakest_cta_label?: {
    label: string;
    shown_count: number;
    clicked_count: number;
    ctr: number;
  } | null;
  funnel: {
    cta_shown: number;
    cta_clicked: number;
    lead_created: number;
    lead_sent: number;
  };
}

interface DeliveryHealthPayload {
  smtp_configured: boolean;
  smtp_source?: string;
  retry_automation_enabled?: boolean;
  retry_automation_status?: "configured" | "not_configured";
  counts: {
    sent: number;
    failed: number;
    pending: number;
    pending_retry: number;
    retry_queue_due: number;
  };
  last_retry_run?: {
    id: string;
    organization_id?: string | null;
    trigger_type: "manual" | "cron" | string;
    processed: number;
    succeeded: number;
    failed: number;
    skipped: number;
    created_at?: string | null;
  } | null;
  recent_events: Array<{
    id: string;
    lead_id: string;
    event_type: string;
    message?: string | null;
    error_code?: string | null;
    error_detail?: string | null;
    created_at?: string | null;
  }>;
}

const BRAND = "#7758f6";
function parseDateMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const asNumber = Number(value);
  if (Number.isFinite(asNumber) && asNumber > 0) {
    return value.length >= 13 ? asNumber : asNumber * 1000;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function canDeleteWorkspaceFn(workspace: WorkspaceItem | null): boolean {
  if (!workspace) return false;
  const status = String(workspace.subscription_status || "");
  if (status === "active") return false;
  const periodEndMs = parseDateMs(workspace.current_period_end ?? null);
  const hasPaidPeriodStillRunning =
    Boolean(workspace.cancel_at_period_end) &&
    periodEndMs !== null &&
    periodEndMs > Date.now();
  return !hasPaidPeriodStillRunning;
}

const SettingPage = () => {
  const { dictionary: t } = useDashboardI18n();
  const bot = t.dashboard.chatbot;
  const router = useRouter();
  const [billing, setBilling] = useState<BillingData>({
    plan: "free",
  });
  const [confirmedCurrentPlan, setConfirmedCurrentPlan] = useState<string>("free");

  const [loadingBilling, setLoadingBilling] = useState(true);
  const [isPlanConfirmModalOpen, setIsPlanConfirmModalOpen] = useState(false);
  const [pendingTargetPlan, setPendingTargetPlan] = useState<BillingPlanKey | null>(null);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [workspaces, setWorkspaces] = useState<WorkspaceItem[]>([]);
  const [activeWorkspaceOrgId, setActiveWorkspaceOrgId] = useState<string | null>(
    null
  );
  const didInitFetchRef = useRef(false);
  const didStartStripePollingRef = useRef(false);
  const [isDeleteWorkspaceModalOpen, setIsDeleteWorkspaceModalOpen] =
    useState(false);
  const [workspaceDeleteError, setWorkspaceDeleteError] = useState("");
  const [isDeletingWorkspace, setIsDeletingWorkspace] = useState(false);
  const [smtpMessage, setSmtpMessage] = useState<string | null>(null);
  const [smtpMessageKind, setSmtpMessageKind] = useState<"success" | "error" | null>(
    null
  );
  const [leads, setLeads] = useState<LeadListItem[]>([]);
  const [loadingLeads, setLoadingLeads] = useState(false);
  const [retryingLeadId, setRetryingLeadId] = useState<string | null>(null);
  const [outcomeOverview, setOutcomeOverview] = useState<OutcomeOverviewPayload | null>(
    null
  );
  const [loadingOutcomeOverview, setLoadingOutcomeOverview] = useState(false);
  const [metricsRange, setMetricsRange] = useState<MetricsRange>("7d");
  const [outcomeMetrics, setOutcomeMetrics] = useState<OutcomeMetricsPayload | null>(null);
  const [loadingOutcomeMetrics, setLoadingOutcomeMetrics] = useState(false);
  const [recommendations, setRecommendations] = useState<OutcomeRecommendation[]>([]);
  const [quickCtaLabel, setQuickCtaLabel] = useState("");
  const [quickCtaSecondaryLabel, setQuickCtaSecondaryLabel] = useState("");
  const [quickLeadMagnet, setQuickLeadMagnet] = useState("");
  const [quickLeadDestinationEmail, setQuickLeadDestinationEmail] = useState("");
  const [quickTargetAudience, setQuickTargetAudience] = useState("");
  const [quickCtaUrl, setQuickCtaUrl] = useState("");
  const [quickMainOutcome, setQuickMainOutcome] = useState("");
  const [leadDeliveryPreview, setLeadDeliveryPreview] = useState<{
    delivery_method: string;
    summary: string;
    detail: string;
  } | null>(null);
  const [settingsPbAdvancedOpen, setSettingsPbAdvancedOpen] = useState(false);
  const [savingQuickOutcome, setSavingQuickOutcome] = useState(false);
  const [deliveryHealth, setDeliveryHealth] = useState<DeliveryHealthPayload | null>(null);
  const [loadingDeliveryHealth, setLoadingDeliveryHealth] = useState(false);
  const [processingRetriesNow, setProcessingRetriesNow] = useState(false);
  const [promotingWinner, setPromotingWinner] = useState(false);
  const [loadingPlanAction, setLoadingPlanAction] = useState<BillingPlanKey | null>(null);
  const [isOpeningPortal, setIsOpeningPortal] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [portalError, setPortalError] = useState<string | null>(null);
  const [planSwitchInfo, setPlanSwitchInfo] = useState<string | null>(null);

  useEffect(() => {
    if (didInitFetchRef.current) return;
    didInitFetchRef.current = true;

    const fetchData = async () => {
      try {
        const [meRes, workspacesRes] = await Promise.all([
          fetch("/api/me", { cache: "no-store" }),
          fetch("/api/workspaces", { cache: "no-store" }),
        ]);
        const [parsed, workspacesParsed] = await Promise.all([
          safeReadResponseJson<BillingData>(meRes, "/api/me"),
          safeReadResponseJson<{ workspaces?: any[] }>(
            workspacesRes,
            "/api/workspaces"
          ),
        ]);

        if (parsed.ok && parsed.data) {
          setBilling(parsed.data);
          setConfirmedCurrentPlan(String(parsed.data.plan || "free"));
        } else if (process.env.NODE_ENV !== "production") {
          console.error("[SETTINGS] Failed to load billing", {
            endpoint: "/api/me",
            status: parsed.status,
            raw: parsed.raw.slice(0, 500),
          });
        }

        const workspacesData = Array.isArray(workspacesParsed.data?.workspaces)
          ? (workspacesParsed.data.workspaces as WorkspaceItem[])
          : [];
        setWorkspaces(workspacesData);
        const activeWorkspace = workspacesData.find((w) => w?.active) || null;
        setActiveWorkspaceOrgId(activeWorkspace?.id ?? null);
        logBillingTrace("settings-fetch", {
          activeOrganizationIdUI: activeWorkspace?.id ?? null,
          checkoutOrganizationId: null,
          webhookUpdatedOrganizationId: null,
          apiMeOrganizationId: parsed.data?.organization_id ?? null,
          apiWorkspacesActiveOrganizationId: activeWorkspace?.id ?? null,
          can_use_pro_features: parsed.data?.can_use_pro_features ?? null,
        });
      } catch (error) {
        console.error("Failed to fetch data:", error);
      } finally {
        setLoadingBilling(false);
      }
    };

    const syncAfterStripeSuccess = async () => {
      if (didStartStripePollingRef.current) return;
      didStartStripePollingRef.current = true;
      const params = new URLSearchParams(window.location.search);
      const checkoutSessionId = params.get("session_id");
      if (checkoutSessionId) {
        try {
          await fetch("/api/stripe/sync-checkout-session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionId: checkoutSessionId }),
          });
        } catch {
          // Polling below still runs if sync fails.
        }
      }
      router.refresh();
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(ZEDCHAT_WORKSPACES_REFRESH_EVENT));
      }
      const maxPolls = 10;
      for (let i = 0; i < maxPolls; i += 1) {
        const [meRes, workspacesRes] = await Promise.all([
          fetch("/api/me", { cache: "no-store" }),
          fetch("/api/workspaces", { cache: "no-store" }),
        ]);
        const [parsed, workspacesParsed] = await Promise.all([
          safeReadResponseJson<BillingData>(meRes, "/api/me"),
          safeReadResponseJson<{ workspaces?: any[] }>(
            workspacesRes,
            "/api/workspaces"
          ),
        ]);
        if (parsed.ok && parsed.data) {
          setBilling(parsed.data);
          setConfirmedCurrentPlan(String(parsed.data.plan || "free"));
          const workspacesData = Array.isArray(workspacesParsed.data?.workspaces)
            ? (workspacesParsed.data.workspaces as WorkspaceItem[])
            : [];
          setWorkspaces(workspacesData);
          const activeWorkspace = workspacesData.find((w) => w?.active) || null;
          setActiveWorkspaceOrgId(activeWorkspace?.id ?? null);

          const isProNow = isActiveWorkspacePro({
            organization_id: parsed.data.organization_id ?? null,
            plan: parsed.data.plan ?? "free",
            subscription_status: parsed.data.subscription_status ?? null,
            current_period_end: parsed.data.current_period_end ?? null,
            trial_end: parsed.data.trial_end ?? null,
            cancel_at_period_end: parsed.data.cancel_at_period_end ?? false,
            can_use_pro_features:
              typeof parsed.data.can_use_pro_features === "boolean"
                ? parsed.data.can_use_pro_features
                : null,
          });
          logBillingTrace("settings-poll", {
            pollIndex: i + 1,
            activeOrganizationIdUI: activeWorkspace?.id ?? null,
            checkoutOrganizationId: null,
            webhookUpdatedOrganizationId: null,
            apiMeOrganizationId: parsed.data.organization_id ?? null,
            apiWorkspacesActiveOrganizationId: activeWorkspace?.id ?? null,
            can_use_pro_features: parsed.data.can_use_pro_features ?? null,
            activeWorkspacePlan: activeWorkspace?.plan ?? null,
            activeWorkspaceStatus: activeWorkspace?.subscription_status ?? null,
            isProNow,
          });
          if (process.env.NODE_ENV !== "production" && i === maxPolls - 1) {
            console.info("[SETTINGS] Polling window finished", {
              latestPlan: parsed.data.plan ?? null,
              latestStatus: parsed.data.subscription_status ?? null,
              latestWorkspacePlan: activeWorkspace?.plan ?? null,
            });
          }
        }
        await new Promise((resolve) => window.setTimeout(resolve, 1000));
      }
    };

    const hasStripeResult =
      typeof window !== "undefined" &&
      (window.location.search.includes("stripe=success") ||
        window.location.search.includes("stripe=canceled") ||
        window.location.search.includes("stripe=portal_return") ||
        window.location.search.includes("stripe=change_plan_return") ||
        window.location.search.includes("stripe=change_plan_success") ||
        window.location.search.includes("stripe=change_plan_cancelled"));
    if (
      hasStripeResult &&
      (window.location.search.includes("stripe=success") ||
        window.location.search.includes("stripe=portal_return") ||
        window.location.search.includes("stripe=change_plan_return") ||
        window.location.search.includes("stripe=change_plan_success"))
    ) {
      syncAfterStripeSuccess().finally(() => setLoadingBilling(false));
      return;
    }

    fetchData();
  }, []);

  const canUsePro = isActiveWorkspacePro({
    organization_id: billing.organization_id ?? null,
    plan: billing.plan ?? "free",
    subscription_status: billing.subscription_status ?? null,
    current_period_end: billing.current_period_end ?? null,
    trial_end: billing.trial_end ?? null,
    cancel_at_period_end: billing.cancel_at_period_end ?? false,
    can_use_pro_features:
      typeof billing.can_use_pro_features === "boolean"
        ? billing.can_use_pro_features
        : null,
  });
  const resolvedActiveWorkspace =
    workspaces.find((workspace) => workspace.id === activeWorkspaceOrgId) ||
    workspaces.find((workspace) => workspace.active) ||
    null;
  const resolvedActiveWorkspaceRole =
    resolvedActiveWorkspace?.current_user_role ??
    (resolvedActiveWorkspace?.role as "owner" | "admin" | "member" | null) ??
    null;
  const activeWorkspaceName = resolvedActiveWorkspace?.name ?? null;
  const canManageBilling =
    resolvedActiveWorkspaceRole === "owner" || resolvedActiveWorkspaceRole === "admin";
  const canManageSmtp = false;
  const canDeleteWorkspace = resolvedActiveWorkspaceRole === "owner";
  const isActiveWorkspaceDeletable = canDeleteWorkspaceFn(resolvedActiveWorkspace);
  const showInternalAdminPanels = false;
  const showBillingSection = true;
  const usagePercent = Number(billing.monthly_messages_usage_percent ?? 0);
  const showSoftUsageWarning = canUsePro && usagePercent >= 80 && usagePercent < 100;
  const showHardUsageWarning = canUsePro && usagePercent >= 100;
  const paidPlans = getAllPaidPlans();
  const currentNormalizedPlan = normalizePlanKey(
    confirmedCurrentPlan || billing.plan || "free"
  );
  const normalizedStatus = String(billing.subscription_status || "").toLowerCase().trim();
  const hasStripeCustomer = Boolean(String(billing.stripe_customer_id || "").trim());
  const hasStripeSubscription = Boolean(String(billing.stripe_subscription_id || "").trim());
  const shouldTryPlanChangeFirst =
    Boolean(String(billing.stripe_subscription_id || "").trim()) &&
    ["active", "trialing", "past_due"].includes(normalizedStatus);
  const billingFlowState: "no_plan" | "paid_active" | "paid_inactive" =
    canUsePro || normalizedStatus === "active"
      ? "paid_active"
      : hasStripeCustomer || hasStripeSubscription || normalizedStatus === "canceled"
      ? "paid_inactive"
      : "no_plan";
  const canOpenBillingPortal = hasStripeCustomer && billingFlowState !== "no_plan";
  const hasDuplicateActiveSubscriptions =
    Boolean(billing.has_duplicate_active_subscriptions) ||
    Number(billing.active_stripe_subscriptions_count || 0) > 1;
  const scheduledPlan = String(billing.scheduled_plan || "").trim().toLowerCase();
  const hasScheduledPlan = ["starter", "growth", "pro"].includes(scheduledPlan);
  const scheduledPlanLabel = hasScheduledPlan
    ? getPlanDisplayName(scheduledPlan)
    : null;
  const scheduledPlanEffectiveMs = billing.scheduled_plan_effective_at
    ? Date.parse(billing.scheduled_plan_effective_at)
    : Number.NaN;
  const scheduledPlanEffectiveLabel = Number.isFinite(scheduledPlanEffectiveMs)
    ? new Date(scheduledPlanEffectiveMs).toLocaleDateString()
    : null;
  const billingCopy = t.settings.billing;
  const planDescriptions: Record<BillingPlanKey, string> = {
    starter: billingCopy.planDescriptions.starter,
    growth: billingCopy.planDescriptions.growth,
    pro: billingCopy.planDescriptions.pro,
  };
  const pendingPlanMeta = pendingTargetPlan
    ? paidPlans.find((item) => item.key === pendingTargetPlan) || null
    : null;

  useEffect(() => {
    if (process.env.NODE_ENV === "production") return;
    const payload = {
      activeWorkspaceId: activeWorkspaceOrgId,
      activeWorkspaceSlug: null,
      resolvedActiveWorkspace: resolvedActiveWorkspace
        ? {
            id: resolvedActiveWorkspace.id,
            name: resolvedActiveWorkspace.name,
            current_user_role:
              resolvedActiveWorkspace.current_user_role ?? resolvedActiveWorkspace.role ?? null,
          }
        : null,
      resolvedActiveWorkspaceRole,
      canManageBilling,
      canManageSmtp,
      canDeleteWorkspace,
    };
    console.log("[SETTINGS] active-workspace-role-debug", payload);
  }, [
    activeWorkspaceOrgId,
    resolvedActiveWorkspace,
    resolvedActiveWorkspaceRole,
    canManageBilling,
    canManageSmtp,
    canDeleteWorkspace,
  ]);

  const loadRecentLeads = async () => {
    if (!showInternalAdminPanels || !canManageSmtp || !activeWorkspaceOrgId) {
      setLeads([]);
      return;
    }
    setLoadingLeads(true);
    try {
      const res = await fetch("/api/chat/leads?limit=20", { cache: "no-store" });
      const parsed = await safeReadResponseJson<{ leads?: LeadListItem[]; error?: string }>(
        res,
        "/api/chat/leads"
      );
      if (parsed.ok) {
        setLeads(Array.isArray(parsed.data?.leads) ? parsed.data.leads : []);
      }
    } finally {
      setLoadingLeads(false);
    }
  };

  useEffect(() => {
    if (!showInternalAdminPanels) return;
    void loadRecentLeads();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspaceOrgId, canManageSmtp, showInternalAdminPanels]);

  useEffect(() => {
    const loadOutcomeOverview = async () => {
      if (!canManageSmtp || !activeWorkspaceOrgId) {
        setOutcomeOverview(null);
        return;
      }
      if (!showInternalAdminPanels) {
        setOutcomeOverview(null);
        return;
      }
      setLoadingOutcomeOverview(true);
      try {
        const res = await fetch("/api/outcome/overview", { cache: "no-store" });
        const parsed = await safeReadResponseJson<OutcomeOverviewPayload & { error?: string }>(
          res,
          "/api/outcome/overview"
        );
        if (parsed.ok && parsed.data?.outcome) {
          const data = parsed.data as OutcomeOverviewPayload;
          setOutcomeOverview(data);
          const om = data.outcome.mode;
          if (om === "lead" || om === "product" || om === "booking") {
            const defaultCta =
              om === "lead"
                ? t.dashboard.chatbot.defaultLeadCtaLabel
                : OUTCOME_CTA_DEFAULTS[om];
            setQuickCtaLabel(data.outcome.cta_label || defaultCta);
          } else {
            setQuickCtaLabel(data.outcome.cta_label || "");
          }
          setQuickCtaSecondaryLabel(data.outcome.cta_secondary_label || "");
          setQuickLeadMagnet(data.outcome.lead_magnet || "");
          setQuickLeadDestinationEmail(data.outcome.lead_destination_email || "");
          setQuickTargetAudience(data.outcome.target_audience || "");
          setQuickCtaUrl(data.outcome.cta_url || "");
          setQuickMainOutcome(data.outcome.main_outcome || "");
          try {
            const ldRes = await fetch("/api/outcome/lead-delivery-info", {
              cache: "no-store",
            });
            const ldParsed = await safeReadResponseJson<{
              delivery_method: string;
              summary: string;
              detail: string;
            }>(ldRes, "/api/outcome/lead-delivery-info");
            if (ldParsed.ok && ldParsed.data) {
              setLeadDeliveryPreview(ldParsed.data);
            } else {
              setLeadDeliveryPreview(null);
            }
          } catch {
            setLeadDeliveryPreview(null);
          }
        } else {
          setOutcomeOverview(null);
          setLeadDeliveryPreview(null);
        }
      } finally {
        setLoadingOutcomeOverview(false);
      }
    };
    void loadOutcomeOverview();
  }, [activeWorkspaceOrgId, canManageSmtp, showInternalAdminPanels, t]);

  useEffect(() => {
    setSettingsPbAdvancedOpen(false);
  }, [outcomeOverview?.outcome.mode]);

  useEffect(() => {
    const loadOutcomeMetrics = async () => {
      if (!canManageSmtp || !activeWorkspaceOrgId) {
        setOutcomeMetrics(null);
        return;
      }
      if (!showInternalAdminPanels) {
        setOutcomeMetrics(null);
        return;
      }
      setLoadingOutcomeMetrics(true);
      try {
        const res = await fetch(`/api/outcome/metrics?range=${metricsRange}`, {
          cache: "no-store",
        });
        const parsed = await safeReadResponseJson<OutcomeMetricsPayload & { error?: string }>(
          res,
          "/api/outcome/metrics"
        );
        if (parsed.ok && parsed.data?.range) {
          setOutcomeMetrics(parsed.data as OutcomeMetricsPayload);
        } else {
          setOutcomeMetrics(null);
        }
      } finally {
        setLoadingOutcomeMetrics(false);
      }
    };
    void loadOutcomeMetrics();
  }, [activeWorkspaceOrgId, canManageSmtp, metricsRange, showInternalAdminPanels]);

  const loadDeliveryHealth = async () => {
    if (!showInternalAdminPanels || !canManageSmtp || !activeWorkspaceOrgId) {
      setDeliveryHealth(null);
      return;
    }
    setLoadingDeliveryHealth(true);
    try {
      const res = await fetch("/api/chat/lead/delivery-health", { cache: "no-store" });
      const parsed = await safeReadResponseJson<DeliveryHealthPayload & { error?: string }>(
        res,
        "/api/chat/lead/delivery-health"
      );
      if (parsed.ok && parsed.data?.counts) {
        setDeliveryHealth(parsed.data as DeliveryHealthPayload);
      } else {
        setDeliveryHealth(null);
      }
    } finally {
      setLoadingDeliveryHealth(false);
    }
  };

  useEffect(() => {
    if (!showInternalAdminPanels) return;
    void loadDeliveryHealth();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspaceOrgId, canManageSmtp, showInternalAdminPanels]);

  useEffect(() => {
    setRecommendations(
      buildOutcomeRecommendations({
        metrics: outcomeMetrics,
        overview: outcomeOverview,
      })
    );
  }, [outcomeMetrics, outcomeOverview]);

  const handleRetryLead = async (leadId: string) => {
    if (!canManageSmtp || !leadId) return;
    setRetryingLeadId(leadId);
    try {
      const res = await fetch("/api/chat/lead/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lead_id: leadId }),
      });
      const parsed = await safeReadResponseJson<{ ok?: boolean; message?: string; error?: string }>(
        res,
        "/api/chat/lead/retry"
      );
      if (!parsed.ok) {
        setSmtpMessage(parsed.data?.message || parsed.data?.error || "Lead retry failed.");
        setSmtpMessageKind("error");
      } else {
        setSmtpMessage("Lead delivery retried successfully.");
        setSmtpMessageKind("success");
      }
      await loadRecentLeads();
    } finally {
      setRetryingLeadId(null);
    }
  };

  const handleSaveQuickOutcome = async () => {
    if (!canManageSmtp || !outcomeOverview) return;
    const { enabled, mode } = outcomeOverview.outcome;
    if (!enabled || mode === "none") return;

    if (mode === "lead") {
      if (!quickLeadDestinationEmail.trim()) {
        setSmtpMessage("Lead destination email is required for lead capture.");
        setSmtpMessageKind("error");
        return;
      }
      if (!isValidEmailBasic(quickLeadDestinationEmail)) {
        setSmtpMessage("Enter a valid lead destination email.");
        setSmtpMessageKind("error");
        return;
      }
    }

    setSavingQuickOutcome(true);
    try {
      const payload: Record<string, string> = {};
      if (mode === "lead") {
        payload.cta_label = quickCtaLabel;
        payload.cta_secondary_label = quickCtaSecondaryLabel;
        payload.lead_magnet = quickLeadMagnet;
        payload.lead_destination_email = quickLeadDestinationEmail;
        payload.target_audience = quickTargetAudience;
        payload.cta_url = quickCtaUrl;
        payload.main_outcome = quickMainOutcome;
      } else if (mode === "product" || mode === "booking") {
        payload.cta_label = quickCtaLabel;
        payload.target_audience = quickTargetAudience;
        payload.main_outcome = quickMainOutcome;
      }

      const res = await fetch("/api/outcome/quick-update", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const parsed = await safeReadResponseJson<{ ok?: boolean; error?: string; message?: string }>(
        res,
        "/api/outcome/quick-update"
      );
      if (parsed.ok && parsed.data?.ok) {
        setSmtpMessage("Outcome quick fields saved.");
        setSmtpMessageKind("success");
        const refreshedOverview = await fetch("/api/outcome/overview", { cache: "no-store" });
        const overviewParsed = await safeReadResponseJson<
          OutcomeOverviewPayload & { error?: string }
        >(refreshedOverview, "/api/outcome/overview");
        if (overviewParsed.ok && overviewParsed.data?.outcome) {
          setOutcomeOverview(overviewParsed.data as OutcomeOverviewPayload);
        }
      } else {
        setSmtpMessage(
          parsed.data?.message || parsed.data?.error || "Failed to save outcome quick fields."
        );
        setSmtpMessageKind("error");
      }
    } finally {
      setSavingQuickOutcome(false);
    }
  };

  const handleProcessRetriesNow = async () => {
    if (!canManageSmtp) return;
    setProcessingRetriesNow(true);
    try {
      const res = await fetch("/api/chat/lead/process-retries", { method: "POST" });
      const parsed = await safeReadResponseJson<{
        ok?: boolean;
        processed?: number;
        succeeded?: number;
        failed?: number;
        skipped?: number;
        locked?: boolean;
        error?: string;
      }>(res, "/api/chat/lead/process-retries");
      if (parsed.ok && parsed.data?.ok) {
        setSmtpMessage(
          parsed.data.locked
            ? "Retry runner is already active. Skipped this manual run."
            : `Retries processed: ${parsed.data.processed ?? 0}, succeeded: ${
                parsed.data.succeeded ?? 0
              }, failed: ${parsed.data.failed ?? 0}, skipped: ${parsed.data.skipped ?? 0}.`
        );
        setSmtpMessageKind("success");
      } else {
        setSmtpMessage(parsed.data?.error || "Failed to process retries.");
        setSmtpMessageKind("error");
      }
      await Promise.all([loadRecentLeads(), loadDeliveryHealth()]);
    } finally {
      setProcessingRetriesNow(false);
    }
  };

  const handlePromoteCtaWinner = async () => {
    if (!canManageSmtp) return;
    setPromotingWinner(true);
    try {
      const res = await fetch("/api/outcome/promote-cta-winner", { method: "POST" });
      const parsed = await safeReadResponseJson<{
        ok?: boolean;
        promoted?: boolean;
        message?: string;
        error?: string;
      }>(res, "/api/outcome/promote-cta-winner");
      if (parsed.ok && parsed.data?.ok) {
        setSmtpMessage(
          parsed.data.promoted
            ? "Winner promoted to primary CTA label."
            : parsed.data.message || "Primary CTA already winning."
        );
        setSmtpMessageKind("success");
      } else {
        setSmtpMessage(parsed.data?.error || "Failed to promote CTA winner.");
        setSmtpMessageKind("error");
      }
      const [overviewRes, metricsRes] = await Promise.all([
        fetch("/api/outcome/overview", { cache: "no-store" }),
        fetch(`/api/outcome/metrics?range=${metricsRange}`, { cache: "no-store" }),
      ]);
      const [overviewParsed, metricsParsed] = await Promise.all([
        safeReadResponseJson<OutcomeOverviewPayload & { error?: string }>(
          overviewRes,
          "/api/outcome/overview"
        ),
        safeReadResponseJson<OutcomeMetricsPayload & { error?: string }>(
          metricsRes,
          "/api/outcome/metrics"
        ),
      ]);
      if (overviewParsed.ok && overviewParsed.data?.outcome) {
        setOutcomeOverview(overviewParsed.data as OutcomeOverviewPayload);
      }
      if (metricsParsed.ok && metricsParsed.data?.range) {
        setOutcomeMetrics(metricsParsed.data as OutcomeMetricsPayload);
      }
    } finally {
      setPromotingWinner(false);
    }
  };

  useEffect(() => {
    logBillingTrace("settings-render", {
      activeOrganizationIdUI: activeWorkspaceOrgId,
      checkoutOrganizationId: null,
      webhookUpdatedOrganizationId: null,
      apiMeOrganizationId: billing.organization_id ?? null,
      apiWorkspacesActiveOrganizationId: activeWorkspaceOrgId,
      can_use_pro_features: billing.can_use_pro_features ?? null,
      activeWorkspacePlan: resolvedActiveWorkspace?.plan ?? null,
      activeWorkspaceStatus: resolvedActiveWorkspace?.subscription_status ?? null,
      billing_row_organization_id: billing.billing_row_organization_id ?? null,
      plan: billing.plan ?? null,
      subscription_status: billing.subscription_status ?? null,
      canUsePro,
    });
  }, [
    activeWorkspaceOrgId,
    resolvedActiveWorkspace?.plan,
    resolvedActiveWorkspace?.subscription_status,
    billing.organization_id,
    billing.billing_row_organization_id,
    billing.plan,
    billing.subscription_status,
    billing.can_use_pro_features,
    canUsePro,
  ]);

  // ✅ VARMA LOGOUT: full page navigation -> server route tyhjentää cookiet
  const handleLogout = () => {
    if (isLoggingOut) return;
    if (!confirm(t.settings.session.confirmSignOut)) return;

    setIsLoggingOut(true);
    window.location.href = "/auth/logout";
  };

  const handleManageSubscription = async () => {
    if (isOpeningPortal || loadingPlanAction) return;
    setPortalError(null);
    setIsOpeningPortal(true);
    try {
      const response = await fetch("/api/stripe/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: activeWorkspaceOrgId,
          workspaceId: activeWorkspaceOrgId,
        }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null);
        console.error(
          "[SETTINGS] Portal request failed JSON",
          JSON.stringify({
            endpoint: "/api/stripe/portal",
            status: response.status,
            statusText: response.statusText,
            workspaceId: activeWorkspaceOrgId ?? null,
            responseBody: body,
          })
        );
        const message =
          body && typeof body === "object" && (body.message || body.error)
            ? String(body.message || body.error)
            : "Billing-portaalin avaaminen epäonnistui.";
        setPortalError(message);
        return;
      }

      const data = await response.json().catch(() => null);
      if (data?.url && typeof data.url === "string") {
        window.location.href = data.url;
      } else {
        console.error(
          "[SETTINGS] Portal request missing redirect url",
          JSON.stringify({
            endpoint: "/api/stripe/portal",
            status: response.status,
            statusText: response.statusText,
            workspaceId: activeWorkspaceOrgId ?? null,
            responseBody: data,
          })
        );
        setPortalError("Billing-portaalin avaaminen epäonnistui.");
      }
    } catch (error) {
      console.error(
        "[SETTINGS] Portal request failed JSON",
        JSON.stringify({
          endpoint: "/api/stripe/portal",
          workspaceId: activeWorkspaceOrgId ?? null,
          error: error instanceof Error ? error.message : String(error || "Unknown error"),
        })
      );
      setPortalError("Billing-portaalin avaaminen epäonnistui.");
    } finally {
      setIsOpeningPortal(false);
    }
  };

  const handleUpgrade = async (plan: BillingPlanKey = "growth") => {
    if (loadingPlanAction) return;
    setCheckoutError(null);
    setPortalError(null);
    setPlanSwitchInfo(null);
    setLoadingPlanAction(plan);
    try {
      const bodyBase = {
        organizationId: activeWorkspaceOrgId,
        workspaceId: activeWorkspaceOrgId,
        activeWorkspaceOrgIdUI: activeWorkspaceOrgId,
        plan,
      };

      const refreshMeBilling = async () => {
        const [meRes, workspacesRes] = await Promise.all([
          fetch("/api/me", { cache: "no-store" }),
          fetch("/api/workspaces", { cache: "no-store" }),
        ]);
        const [parsed, workspacesParsed] = await Promise.all([
          safeReadResponseJson<BillingData>(meRes, "/api/me"),
          safeReadResponseJson<{ workspaces?: any[] }>(
            workspacesRes,
            "/api/workspaces"
          ),
        ]);
        if (parsed.ok && parsed.data) {
          setBilling(parsed.data);
          setConfirmedCurrentPlan(String(parsed.data.plan || "free"));
        }
        const workspacesData = Array.isArray(workspacesParsed.data?.workspaces)
          ? (workspacesParsed.data.workspaces as WorkspaceItem[])
          : [];
        setWorkspaces(workspacesData);
        const activeWorkspace = workspacesData.find((w) => w?.active) || null;
        setActiveWorkspaceOrgId(activeWorkspace?.id ?? null);
      };

      const refreshMeBillingWithRetries = async (retries = 2) => {
        for (let i = 0; i < retries; i += 1) {
          await refreshMeBilling();
          if (i < retries - 1) {
            await new Promise((resolve) => window.setTimeout(resolve, 1250));
          }
        }
      };

      const parseResponseBody = async (res: Response) => {
        let responseBody: any = null;
        let responseText = "";
        try {
          responseText = await res.text();
          responseBody = responseText ? JSON.parse(responseText) : null;
        } catch {
          responseBody = responseText || null;
        }
        return responseBody;
      };

      if (shouldTryPlanChangeFirst) {
        const changeRes = await fetch("/api/stripe/change-plan", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bodyBase),
        });
        const changeBody = await parseResponseBody(changeRes);
        if (changeRes.ok && (changeBody?.noop || changeBody?.ok)) {
          const nextCurrentPlan = String(
            changeBody?.plan || changeBody?.current_plan || billing.plan || "free"
          );
          setBilling((prev) => ({
            ...prev,
            plan: nextCurrentPlan,
            scheduled_plan: changeBody?.downgrade_scheduled
              ? typeof changeBody?.scheduled_plan === "string"
                ? changeBody.scheduled_plan
                : prev.scheduled_plan ?? null
              : null,
            scheduled_plan_effective_at: changeBody?.downgrade_scheduled
              ? typeof changeBody?.scheduled_plan_effective_at === "string"
                ? changeBody.scheduled_plan_effective_at
                : prev.scheduled_plan_effective_at ?? null
              : null,
          }));
          setConfirmedCurrentPlan(nextCurrentPlan);
          setPlanSwitchInfo(
            String(
              changeBody?.message ||
                (changeBody?.noop
                  ? "Already on this plan."
                  : "Plan updated. Billing details will refresh shortly.")
            )
          );
          await refreshMeBillingWithRetries(changeBody?.downgrade_scheduled ? 3 : 4);
          router.refresh();
          return;
        }
        if (changeRes.status === 409 && changeBody?.use_checkout) {
          // No billable subscription in Stripe — fall through to checkout
        } else if (!changeRes.ok) {
          const uiError =
            (changeBody &&
              typeof changeBody === "object" &&
              (changeBody.message || changeBody.error)) ||
            "Paketin vaihto epäonnistui. Tarkista maksutapa Stripe-portaalissa.";
          setCheckoutError(String(uiError));
          console.error("[SETTINGS] change-plan failed JSON", JSON.stringify({
            endpoint: "/api/stripe/change-plan",
            status: changeRes.status,
            statusText: changeRes.statusText,
            selectedPlan: plan,
            workspaceId: activeWorkspaceOrgId,
            responseBody: changeBody,
          }));
          return;
        }
      }

      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(bodyBase),
      });

      const responseBody = await parseResponseBody(res);

      if (res.ok && responseBody?.noop) {
        await refreshMeBillingWithRetries(2);
        return;
      }

      if (!res.ok) {
        if (res.status === 409 && responseBody?.use_change_plan) {
          const res2 = await fetch("/api/stripe/change-plan", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(bodyBase),
          });
          const body2 = await parseResponseBody(res2);
          if (res2.ok && (body2?.noop || body2?.ok)) {
            const nextCurrentPlan = String(
              body2?.plan || body2?.current_plan || billing.plan || "free"
            );
            setBilling((prev) => ({
              ...prev,
              plan: nextCurrentPlan,
              scheduled_plan: body2?.downgrade_scheduled
                ? typeof body2?.scheduled_plan === "string"
                  ? body2.scheduled_plan
                  : prev.scheduled_plan ?? null
                : null,
              scheduled_plan_effective_at: body2?.downgrade_scheduled
                ? typeof body2?.scheduled_plan_effective_at === "string"
                  ? body2.scheduled_plan_effective_at
                  : prev.scheduled_plan_effective_at ?? null
                : null,
            }));
            setConfirmedCurrentPlan(nextCurrentPlan);
            setPlanSwitchInfo(
              String(
                body2?.message ||
                  (body2?.noop
                    ? "Already on this plan."
                    : "Plan updated. Billing details will refresh shortly.")
              )
            );
            await refreshMeBillingWithRetries(body2?.downgrade_scheduled ? 3 : 4);
            router.refresh();
            return;
          }
          const uiError2 =
            (body2 &&
              typeof body2 === "object" &&
              (body2.message || body2.error)) ||
            "Paketin vaihto epäonnistui. Tarkista maksutapa Stripe-portaalissa.";
          setCheckoutError(String(uiError2));
          console.error("[SETTINGS] change-plan failed JSON", JSON.stringify({
            endpoint: "/api/stripe/change-plan",
            status: res2.status,
            statusText: res2.statusText,
            selectedPlan: plan,
            workspaceId: activeWorkspaceOrgId,
            responseBody: body2,
          }));
          return;
        }
        const backendError =
          responseBody && typeof responseBody === "object" ? responseBody : null;
        const uiError =
          (backendError &&
            (backendError.error ||
              backendError.message ||
              (backendError.required_env
                ? `Missing Stripe configuration: ${backendError.required_env}`
                : null))) ||
          "Could not start checkout.";
        setCheckoutError(String(uiError));
        const debugPayload = {
          endpoint: "/api/stripe/checkout",
          status: res.status,
          statusText: res.statusText,
          selectedPlan: plan,
          workspaceId: activeWorkspaceOrgId,
          responseBody,
        };
        console.error("[SETTINGS] Checkout request failed", debugPayload);
        console.error("[SETTINGS] Checkout request failed JSON", JSON.stringify(debugPayload));
        return;
      }

      if (responseBody && typeof responseBody === "object" && typeof responseBody.url === "string") {
        window.location.href = responseBody.url;
      } else {
        setCheckoutError("Checkout session creation failed.");
        const debugPayload = {
          endpoint: "/api/stripe/checkout",
          status: res.status,
          statusText: res.statusText,
          selectedPlan: plan,
          workspaceId: activeWorkspaceOrgId,
          responseBody,
        };
        console.error("[SETTINGS] Checkout response missing URL", debugPayload);
        console.error("[SETTINGS] Checkout response missing URL JSON", JSON.stringify(debugPayload));
      }
    } catch (error) {
      setCheckoutError("Could not start checkout.");
      const debugPayload = {
        endpoint: "/api/stripe/checkout",
        selectedPlan: plan,
        workspaceId: activeWorkspaceOrgId,
        error: error instanceof Error ? error.message : String(error || "Unknown error"),
      };
      console.error("[SETTINGS] Checkout request crashed", debugPayload);
      console.error("[SETTINGS] Checkout request crashed JSON", JSON.stringify(debugPayload));
    } finally {
      setLoadingPlanAction(null);
    }
  };

  const openPlanConfirmModal = (plan: BillingPlanKey) => {
    if (!canManageBilling || loadingPlanAction !== null) return;
    setPendingTargetPlan(plan);
    setIsPlanConfirmModalOpen(true);
  };

  const handleConfirmPlanSwitch = async () => {
    if (!pendingTargetPlan) return;
    setIsPlanConfirmModalOpen(false);
    await handleUpgrade(pendingTargetPlan);
  };

  const planRank: Record<BillingPlanKey, number> = { starter: 1, growth: 2, pro: 3 };
  const isCurrentPlan = (planKey: BillingPlanKey, currentPlan: string) =>
    currentPlan === planKey;
  const getPlanActionLabel = (planKey: BillingPlanKey, currentPlan: string) => {
    if (isCurrentPlan(planKey, currentPlan)) return billingCopy.actions.currentPlan;
    if (billingFlowState === "no_plan" || currentPlan === "free") {
      return billingCopy.actions.startWith.replace("{plan}", getPlanDisplayName(planKey));
    }
    const currentRank = planRank[currentPlan as BillingPlanKey] ?? 0;
    const nextRank = planRank[planKey];
    if (nextRank > currentRank) {
      return billingCopy.actions.upgradeTo.replace("{plan}", getPlanDisplayName(planKey));
    }
    return billingCopy.actions.switchTo.replace("{plan}", getPlanDisplayName(planKey));
  };

  const handleDeleteWorkspace = async () => {
    if (!activeWorkspaceOrgId || !canDeleteWorkspace || isDeletingWorkspace) {
      return;
    }
    if (!isActiveWorkspaceDeletable) {
      setWorkspaceDeleteError(
        "You can only delete a workspace after its paid subscription has fully ended."
      );
      return;
    }

    setIsDeletingWorkspace(true);
    setWorkspaceDeleteError("");
    try {
      const res = await fetch(`/api/workspaces/${activeWorkspaceOrgId}`, {
        method: "DELETE",
      });
      const parsed = await safeReadResponseJson<{
        success?: boolean;
        error?: string;
        switchedToOrganizationId?: string;
      }>(res, `/api/workspaces/${activeWorkspaceOrgId}`);

      if (parsed.ok && parsed.data?.success) {
        setIsDeleteWorkspaceModalOpen(false);
        setWorkspaceDeleteError("");
        router.refresh();
        window.location.reload();
        return;
      }

      setWorkspaceDeleteError(
        parsed.data?.error || "Failed to delete workspace. Try again."
      );
    } finally {
      setIsDeletingWorkspace(false);
    }
  };

  const getStatusLabel = () => {
    const normalized = String(billing.subscription_status || "").toLowerCase().trim();
    if (!normalized) return "";

    switch (normalized) {
      case "active":
        return billingCopy.statuses.active;
      case "inactive":
        return billingCopy.statuses.inactive;
      case "past_due":
        return billingCopy.statuses.pastDue;
      case "canceled":
        return billingCopy.statuses.canceled;
      default:
        return normalized;
    }
  };

  return (
    <div className="p-6 md:p-8 space-y-8 max-w-5xl mx-auto animate-in fade-in duration-500">
      <div>
        <h1 className="text-2xl font-semibold text-white tracking-tight">
          {t.settings.pageTitle}
        </h1>
        <p className="text-sm text-zinc-400 mt-1">{t.settings.pageDescription}</p>
      </div>

      <DashboardLanguageCard />

      {/* ORGANISAATIO */}
      <Card className="border-white/5 bg-[#0A0A0E]">
        <CardHeader>
          <CardTitle className="text-base font-medium text-white">
            {t.settings.workspace.title}
          </CardTitle>
          <CardDescription>{t.settings.workspace.description}</CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          <p className="text-sm text-zinc-400">{t.settings.workspace.widgetLanguageNote}</p>

          <div className="rounded-lg border border-red-500/20 bg-red-500/5 p-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-red-300">
                  {t.settings.workspace.deleteTitle}
                </p>
                <p className="mt-1 text-xs text-zinc-400">
                  {t.settings.workspace.deleteDescription}
                </p>
                {canDeleteWorkspace && !isActiveWorkspaceDeletable ? (
                  <p className="mt-2 text-xs text-red-300">
                    {t.settings.workspace.deleteAfterPaid}
                  </p>
                ) : null}
                {!canDeleteWorkspace ? (
                  <p className="mt-2 text-xs text-zinc-500">
                    {t.settings.workspace.deleteAdminNote}
                  </p>
                ) : null}
              </div>
              {canDeleteWorkspace ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="border border-red-500/30 text-red-300 hover:bg-red-500/10 hover:text-red-200"
                  onClick={() => {
                    setWorkspaceDeleteError("");
                    setIsDeleteWorkspaceModalOpen(true);
                  }}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  {t.settings.workspace.deleteButton}
                </Button>
              ) : null}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className={`border-white/5 bg-[#0A0A0E] ${showInternalAdminPanels ? "" : "hidden"}`}>
        <CardHeader>
          <CardTitle className="text-base font-medium text-white">Recent leads</CardTitle>
          <CardDescription>Latest lead delivery statuses (max 20).</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {!canManageSmtp ? (
            <p className="text-sm text-zinc-500">
              Only workspace owner/admin can view lead delivery data.
            </p>
          ) : loadingLeads ? (
            <p className="text-sm text-zinc-400">Loading leads...</p>
          ) : leads.length === 0 ? (
            <p className="text-sm text-zinc-500">No leads yet.</p>
          ) : (
            leads.map((lead) => (
              <div
                key={lead.id}
                className="rounded-md border border-white/10 bg-white/5 p-3 flex items-start justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm text-white truncate">{lead.email}</p>
                  <p className="text-xs text-zinc-400 truncate">
                    {lead.name || "No name"} • {lead.created_at || "Unknown time"}
                  </p>
                  <p className="text-xs text-zinc-300">
                    Status:{" "}
                    <span
                      className={
                        lead.status === "sent"
                          ? "text-emerald-300"
                          : lead.status === "failed"
                          ? "text-red-300"
                          : "text-zinc-300"
                      }
                    >
                      {lead.status}
                    </span>
                  </p>
                  {lead.delivery_error ? (
                    <p className="text-xs text-red-300 truncate">{lead.delivery_error}</p>
                  ) : null}
                </div>
                {lead.status === "failed" ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="border border-white/10 text-zinc-200"
                    onClick={() => void handleRetryLead(lead.id)}
                    disabled={retryingLeadId === lead.id}
                  >
                    {retryingLeadId === lead.id ? "Retrying..." : "Retry"}
                  </Button>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card className={`border-white/5 bg-[#0A0A0E] ${showInternalAdminPanels ? "" : "hidden"}`}>
        <CardHeader>
          <CardTitle className="text-base font-medium text-white">
            Delivery health
          </CardTitle>
          <CardDescription>
            SMTP readiness, retry queue state and latest delivery audit events.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!canManageSmtp ? (
            <p className="text-sm text-zinc-500">
              Only workspace owner/admin can view delivery health.
            </p>
          ) : loadingDeliveryHealth ? (
            <p className="text-sm text-zinc-400">Loading delivery health...</p>
          ) : !deliveryHealth ? (
            <p className="text-sm text-zinc-500">Delivery health not available.</p>
          ) : (
            <>
              <div className="rounded-md border border-white/10 bg-white/5 p-3">
                <p className="text-sm text-white">
                  SMTP:{" "}
                  <span
                    className={
                      deliveryHealth.smtp_configured ? "text-emerald-300" : "text-red-300"
                    }
                  >
                    {deliveryHealth.smtp_configured ? "configured" : "not configured"}
                  </span>
                </p>
                <p className="text-xs text-zinc-400 mt-1">
                  Source: {deliveryHealth.smtp_source || "unknown"}
                </p>
                <p className="text-xs text-zinc-400 mt-1">
                  Retry automation:{" "}
                  {deliveryHealth.retry_automation_enabled ? "configured" : "not configured yet"}
                </p>
                <p className="text-[11px] text-zinc-500 mt-1">
                  Status is neutral until your hosting platform starts calling the internal cron
                  endpoint.
                </p>
              </div>

              <div className="rounded-md border border-white/10 bg-white/5 p-3">
                <p className="text-xs text-zinc-400">Last retry run</p>
                {deliveryHealth.last_retry_run ? (
                  <>
                    <p className="text-sm text-white mt-1">
                      {deliveryHealth.last_retry_run.created_at || "Unknown time"}
                    </p>
                    <p className="text-xs text-zinc-300 mt-1">
                      Trigger: {deliveryHealth.last_retry_run.trigger_type}
                    </p>
                    <p className="text-xs text-zinc-300 mt-1">
                      Processed {deliveryHealth.last_retry_run.processed}, succeeded{" "}
                      {deliveryHealth.last_retry_run.succeeded}, failed{" "}
                      {deliveryHealth.last_retry_run.failed}, skipped{" "}
                      {deliveryHealth.last_retry_run.skipped}
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-zinc-500 mt-1">No retry runs recorded yet.</p>
                )}
              </div>

              <div className="grid gap-3 md:grid-cols-5">
                <div className="rounded-md border border-white/10 bg-white/5 p-3">
                  <p className="text-xs text-zinc-400">Sent</p>
                  <p className="text-sm text-emerald-300">{deliveryHealth.counts.sent}</p>
                </div>
                <div className="rounded-md border border-white/10 bg-white/5 p-3">
                  <p className="text-xs text-zinc-400">Failed</p>
                  <p className="text-sm text-red-300">{deliveryHealth.counts.failed}</p>
                </div>
                <div className="rounded-md border border-white/10 bg-white/5 p-3">
                  <p className="text-xs text-zinc-400">Pending</p>
                  <p className="text-sm text-zinc-200">{deliveryHealth.counts.pending}</p>
                </div>
                <div className="rounded-md border border-white/10 bg-white/5 p-3">
                  <p className="text-xs text-zinc-400">Pending retry</p>
                  <p className="text-sm text-zinc-200">{deliveryHealth.counts.pending_retry}</p>
                </div>
                <div className="rounded-md border border-white/10 bg-white/5 p-3">
                  <p className="text-xs text-zinc-400">Retry due now</p>
                  <p className="text-sm text-zinc-200">{deliveryHealth.counts.retry_queue_due}</p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  onClick={() => void handleProcessRetriesNow()}
                  disabled={processingRetriesNow}
                >
                  {processingRetriesNow ? "Processing..." : "Process retries now"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="border border-white/10 text-zinc-300"
                  onClick={() => void loadDeliveryHealth()}
                  disabled={loadingDeliveryHealth || processingRetriesNow}
                >
                  Refresh
                </Button>
              </div>

              <div className="space-y-2">
                <p className="text-sm text-white">Latest delivery events</p>
                {deliveryHealth.recent_events.length === 0 ? (
                  <p className="text-xs text-zinc-500">No delivery events yet.</p>
                ) : (
                  deliveryHealth.recent_events.slice(0, 10).map((event) => (
                    <div
                      key={event.id}
                      className="rounded-md border border-white/10 bg-white/5 p-2.5"
                    >
                      <p className="text-xs text-zinc-200">{event.event_type}</p>
                      <p className="text-xs text-zinc-400 truncate">
                        {event.message || "No message"}
                      </p>
                      {event.error_detail ? (
                        <p className="text-xs text-red-300 truncate">{event.error_detail}</p>
                      ) : null}
                      <p className="text-xs text-zinc-500">{event.created_at || "Unknown time"}</p>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card className={`border-white/5 bg-[#0A0A0E] ${showInternalAdminPanels ? "" : "hidden"}`}>
        <CardHeader>
          <CardTitle className="text-base font-medium text-white">Outcome overview</CardTitle>
          <CardDescription>
            Visibility to current outcome mode, source health and recent CTA activity.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!canManageSmtp ? (
            <p className="text-sm text-zinc-500">
              Only workspace owner/admin can view outcome telemetry.
            </p>
          ) : loadingOutcomeOverview ? (
            <p className="text-sm text-zinc-400">Loading outcome overview...</p>
          ) : !outcomeOverview ? (
            <p className="text-sm text-zinc-500">Outcome overview not available.</p>
          ) : (
            <>
              <div className="rounded-md border border-white/10 bg-white/5 p-3">
                <p className="text-sm text-white">
                  Mode:{" "}
                  <span className="text-zinc-300">
                    {outcomeOverview.outcome.enabled
                      ? outcomeOverview.outcome.mode
                      : "disabled"}
                  </span>
                </p>
                <p className="text-xs text-zinc-300 mt-1">
                  {outcomeOverview.outcome.health_status}
                </p>
                {outcomeOverview.outcome.enabled &&
                outcomeOverview.outcome.mode !== "none" ? (
                  outcomeOverview.outcome.mode === "lead" ? (
                    <div className="mt-3 space-y-1">
                      <p className="text-xs text-zinc-400">
                        Lead destination:{" "}
                        {outcomeOverview.outcome.lead_destination_email || "n/a"}
                      </p>
                      <p className="text-xs text-zinc-400">
                        Lead magnet: {outcomeOverview.outcome.lead_magnet || "n/a"}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {bot.targetAudience}: {outcomeOverview.outcome.target_audience || "n/a"}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {bot.mainOutcome}: {outcomeOverview.outcome.main_outcome || "n/a"}
                      </p>
                      <p className="text-xs text-zinc-400">
                        CTA label: {outcomeOverview.outcome.cta_label || "n/a"}
                      </p>
                      <p className="text-xs text-zinc-400">
                        CTA secondary: {outcomeOverview.outcome.cta_secondary_label || "n/a"}
                      </p>
                      <p className="text-xs text-zinc-400 truncate">
                        CTA URL: {outcomeOverview.outcome.cta_url || "n/a"}
                      </p>
                    </div>
                  ) : (
                    <div className="mt-3 space-y-1">
                      <p className="text-xs text-zinc-500">
                        {outcomeOverview.outcome.mode === "product"
                          ? "Products CSV drives product links."
                          : "Booking CSV drives booking links."}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {bot.targetAudience}: {outcomeOverview.outcome.target_audience || "n/a"}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {bot.mainOutcome}: {outcomeOverview.outcome.main_outcome || "n/a"}
                      </p>
                      <p className="text-xs text-zinc-400">
                        CTA label: {outcomeOverview.outcome.cta_label || "n/a"}
                      </p>
                    </div>
                  )
                ) : null}
              </div>

              <div className="rounded-md border border-white/10 bg-white/5 p-3 space-y-3">
                <p className="text-sm text-white">Quick edit outcome fields</p>
                {!outcomeOverview.outcome.enabled ||
                outcomeOverview.outcome.mode === "none" ? (
                  <p className="text-xs text-zinc-500 leading-relaxed">
                    Choose lead, product or booking to give this chatbot a sales goal. Enable sales outcome and pick a mode in{" "}
                    <span className="text-zinc-400">Chatbot</span> to edit fields here.
                  </p>
                ) : outcomeOverview.outcome.mode === "lead" ? (
                  <>
                    {leadDeliveryPreview ? (
                      <div className="rounded-md border border-white/10 bg-[#050509]/80 px-3 py-2 space-y-1.5">
                        <p className="text-[10px] font-medium uppercase tracking-wide text-zinc-500">
                          {bot.deliveryMethod}
                        </p>
                        <p
                          className={`text-[11px] font-medium ${
                            leadDeliveryPreview.delivery_method === "none"
                              ? "text-amber-300"
                              : "text-emerald-400"
                          }`}
                        >
                          {leadDeliveryPreview.delivery_method === "none"
                            ? bot.deliveryNotConfigured
                            : bot.deliveryReady}
                        </p>
                        <p className="text-xs text-zinc-100">{leadDeliveryPreview.summary}</p>
                        <p className="text-[11px] text-zinc-500 leading-snug">
                          {leadDeliveryPreview.detail}
                        </p>
                        <Link
                          href="/dashboard/global-settings"
                          className="inline-block text-[11px] text-indigo-400 hover:text-indigo-300 underline"
                        >
                          {bot.openSmtpSettings}
                        </Link>
                      </div>
                    ) : null}
                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label className="text-zinc-400">Lead destination email</Label>
                        <Input
                          type="email"
                          value={quickLeadDestinationEmail}
                          onChange={(e) => setQuickLeadDestinationEmail(e.target.value)}
                          className={`bg-white/5 text-white ${
                            quickLeadDestinationEmail.trim() &&
                            !isValidEmailBasic(quickLeadDestinationEmail)
                              ? "border-red-500/50"
                              : "border-white/10"
                          }`}
                          placeholder="leads@company.com"
                          disabled={savingQuickOutcome}
                          autoComplete="email"
                        />
                        {!quickLeadDestinationEmail.trim() ? (
                          <p className="text-[11px] text-amber-200/90">
                            Lead destination email is required for lead capture.
                          </p>
                        ) : null}
                        {quickLeadDestinationEmail.trim() &&
                        !isValidEmailBasic(quickLeadDestinationEmail) ? (
                          <p className="text-[11px] text-red-400">
                            Enter a valid email address.
                          </p>
                        ) : null}
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-zinc-400">Lead magnet label</Label>
                        <Input
                          value={quickLeadMagnet}
                          onChange={(e) => setQuickLeadMagnet(e.target.value)}
                          className="bg-white/5 border-white/10 text-white"
                          placeholder="Free guide / consultation"
                          disabled={savingQuickOutcome}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-zinc-400">Lead CTA label</Label>
                        <Input
                          value={quickCtaLabel}
                          onChange={(e) => setQuickCtaLabel(e.target.value)}
                          onBlur={(e) => {
                            if (!e.target.value.trim()) {
                              setQuickCtaLabel(bot.defaultLeadCtaLabel);
                            }
                          }}
                          className="bg-white/5 border-white/10 text-white"
                          placeholder={bot.defaultLeadCtaLabel}
                          disabled={savingQuickOutcome}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-zinc-400">Secondary CTA label</Label>
                        <Input
                          value={quickCtaSecondaryLabel}
                          onChange={(e) => setQuickCtaSecondaryLabel(e.target.value)}
                          className="bg-white/5 border-white/10 text-white"
                          placeholder="Book a demo"
                          disabled={savingQuickOutcome}
                        />
                      </div>
                      <div className="space-y-1.5 md:col-span-2">
                        <Label className="text-zinc-400">{bot.ctaUrlOptional}</Label>
                        <Input
                          type="url"
                          value={quickCtaUrl}
                          onChange={(e) => setQuickCtaUrl(e.target.value)}
                          className="bg-white/5 border-white/10 text-white"
                          placeholder="https://..."
                          disabled={savingQuickOutcome}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-zinc-400">{bot.targetAudience}</Label>
                        <Input
                          value={quickTargetAudience}
                          onChange={(e) => setQuickTargetAudience(e.target.value)}
                          className="bg-white/5 border-white/10 text-white"
                          placeholder="Who this is for"
                          disabled={savingQuickOutcome}
                        />
                      </div>
                      <div className="space-y-1.5">
                        <Label className="text-zinc-400">{bot.mainOutcome}</Label>
                        <Input
                          value={quickMainOutcome}
                          onChange={(e) => setQuickMainOutcome(e.target.value)}
                          className="bg-white/5 border-white/10 text-white"
                          placeholder="More qualified leads"
                          disabled={savingQuickOutcome}
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <Button
                        type="button"
                        onClick={() => void handleSaveQuickOutcome()}
                        disabled={savingQuickOutcome}
                      >
                        {savingQuickOutcome ? "Saving..." : "Save quick outcome fields"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        className="border border-white/10 text-zinc-300"
                        onClick={() => setQuickCtaLabel(quickCtaSecondaryLabel)}
                        disabled={!quickCtaSecondaryLabel || savingQuickOutcome}
                      >
                        Use secondary as primary
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    {(() => {
                      const pbMode =
                        outcomeOverview.outcome.mode === "product" ? "product" : "booking";
                      const readiness =
                        (pbMode === "product"
                          ? outcomeOverview.recommendation_readiness?.product
                          : outcomeOverview.recommendation_readiness?.booking) || "missing";
                      const status = readiness as "ready" | "weak" | "missing";
                      const src =
                        pbMode === "product"
                          ? outcomeOverview.sources.products
                          : outcomeOverview.sources.booking;
                      const displayName = pbMode === "product" ? "Products" : "Booking";
                      const warn =
                        status === "missing" || status === "weak" ? status : null;
                      const shell =
                        status === "missing"
                          ? "border-red-500/45 bg-red-950/25"
                          : status === "weak"
                          ? "border-amber-500/45 bg-amber-950/20"
                          : "border-white/10 bg-[#050509]/80";
                      return (
                        <div className={`rounded-md border px-3 py-2 space-y-2 ${shell}`}>
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-xs font-medium text-white">
                                Source · {displayName}
                              </p>
                              {!warn ? (
                                <p className="text-[11px] text-zinc-500 mt-0.5">
                                  {readinessLabelHint(pbMode, status)}
                                </p>
                              ) : null}
                            </div>
                            <span
                              className={`shrink-0 text-[11px] font-semibold uppercase tracking-wide px-2.5 py-1 rounded border ${outcomeStatusBadgeClass(
                                status
                              )}`}
                            >
                              {status}
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-500">
                            Rows: {src.rowCount ?? 0}
                            {src.sourceName ? ` · File: ${src.sourceName}` : ""}
                          </p>
                          {warn ? (
                            <>
                              <p className="text-xs text-zinc-100 leading-snug">
                                {outcomeSourceWarningCopy(pbMode, warn)}
                              </p>
                              <Link
                                href="/dashboard/knowledge"
                                className="inline-flex text-xs font-medium text-indigo-400 hover:text-indigo-300 underline"
                              >
                                Add source in Knowledge Base
                              </Link>
                            </>
                          ) : null}
                        </div>
                      );
                    })()}
                    <p className="text-[11px] text-zinc-500 leading-relaxed">
                      {outcomeOverview.outcome.mode === "product"
                        ? "Product links and catalog text come from your Products CSV in Knowledge."
                        : "Booking links come from your Booking CSV in Knowledge."}
                    </p>
                    <div className="space-y-1.5">
                      <Label className="text-zinc-400">
                        {outcomeOverview.outcome.mode === "product"
                          ? "Product CTA label"
                          : "Booking CTA label"}
                      </Label>
                      <Input
                        value={quickCtaLabel}
                        onChange={(e) => setQuickCtaLabel(e.target.value)}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (
                            !v &&
                            (outcomeOverview.outcome.mode === "product" ||
                              outcomeOverview.outcome.mode === "booking")
                          ) {
                            setQuickCtaLabel(
                              OUTCOME_CTA_DEFAULTS[outcomeOverview.outcome.mode]
                            );
                          }
                        }}
                        className="bg-white/5 border-white/10 text-white"
                        placeholder={
                          outcomeOverview.outcome.mode === "product"
                            ? OUTCOME_CTA_DEFAULTS.product
                            : OUTCOME_CTA_DEFAULTS.booking
                        }
                        disabled={savingQuickOutcome}
                      />
                    </div>
                    <div className="border border-white/10 rounded-md overflow-hidden">
                      <button
                        type="button"
                        onClick={() => setSettingsPbAdvancedOpen((o) => !o)}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs text-zinc-300 bg-white/[0.03] hover:bg-white/[0.06]"
                      >
                        <span>Advanced settings</span>
                        <ChevronDown
                          className={`h-4 w-4 text-zinc-500 transition-transform shrink-0 ${
                            settingsPbAdvancedOpen ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                      {settingsPbAdvancedOpen ? (
                        <div className="px-3 pb-3 pt-1 space-y-3 border-t border-white/10 bg-[#050509]/50">
                          <div className="space-y-1.5">
                            <Label className="text-zinc-400">{bot.targetAudience}</Label>
                            <Input
                              value={quickTargetAudience}
                              onChange={(e) => setQuickTargetAudience(e.target.value)}
                              className="bg-white/5 border-white/10 text-white"
                              placeholder="Who this is for"
                              disabled={savingQuickOutcome}
                            />
                          </div>
                          <div className="space-y-1.5">
                            <Label className="text-zinc-400">{bot.mainOutcome}</Label>
                            <Input
                              value={quickMainOutcome}
                              onChange={(e) => setQuickMainOutcome(e.target.value)}
                              className="bg-white/5 border-white/10 text-white"
                              placeholder="More qualified leads"
                              disabled={savingQuickOutcome}
                            />
                          </div>
                        </div>
                      ) : null}
                    </div>
                    <Button
                      type="button"
                      onClick={() => void handleSaveQuickOutcome()}
                      disabled={savingQuickOutcome}
                    >
                      {savingQuickOutcome ? "Saving..." : "Save quick outcome fields"}
                    </Button>
                  </>
                )}
              </div>

              <div className="grid md:grid-cols-2 gap-3">
                <div className="rounded-md border border-white/10 bg-white/5 p-3">
                  <p className="text-sm text-white">Products source</p>
                  <p className="text-xs text-zinc-300 mt-1">
                    {outcomeOverview.sources.products.found
                      ? `Found (${outcomeOverview.sources.products.rowCount} rows)`
                      : "Missing"}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {outcomeOverview.sources.products.sourceName || "No source name"}
                  </p>
                  <p className="text-xs text-zinc-400 mt-1">
                    Recommendation readiness:{" "}
                    {outcomeOverview.recommendation_readiness?.product || "missing"}
                  </p>
                </div>
                <div className="rounded-md border border-white/10 bg-white/5 p-3">
                  <p className="text-sm text-white">Booking source</p>
                  <p className="text-xs text-zinc-300 mt-1">
                    {outcomeOverview.sources.booking.found
                      ? `Found (${outcomeOverview.sources.booking.rowCount} rows)`
                      : "Missing"}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {outcomeOverview.sources.booking.sourceName || "No source name"}
                  </p>
                  <p className="text-xs text-zinc-400 mt-1">
                    Recommendation readiness:{" "}
                    {outcomeOverview.recommendation_readiness?.booking || "missing"}
                  </p>
                </div>
              </div>

              <div className="rounded-md border border-white/10 bg-white/5 p-3">
                <p className="text-sm text-white">Retrieval quality</p>
                <p className="text-xs text-zinc-300 mt-1">
                  Readiness: {outcomeOverview.retrieval_quality?.readiness || "weak"}
                </p>
                <p className="text-xs text-zinc-300">
                  Relevant sources: {outcomeOverview.retrieval_quality?.relevant_source_count ?? 0}
                </p>
                <p className="text-xs text-zinc-300">
                  Selected chunks: {outcomeOverview.retrieval_quality?.selected_chunk_count ?? 0}
                </p>
                <p className="text-xs text-zinc-500 mt-1 truncate">
                  Type distribution:{" "}
                  {outcomeOverview.retrieval_quality?.source_type_distribution
                    ? Object.entries(outcomeOverview.retrieval_quality.source_type_distribution)
                        .map(([key, value]) => `${key}:${value}`)
                        .join(", ")
                    : "n/a"}
                </p>
              </div>

              <div className="rounded-md border border-white/10 bg-white/5 p-3">
                <p className="text-sm text-white">Summary</p>
                <p className="text-xs text-zinc-300 mt-1">
                  CTA shown: {outcomeOverview.summary.cta_shown_count}
                </p>
                <p className="text-xs text-zinc-300">
                  CTA clicked: {outcomeOverview.summary.cta_clicked_count}
                </p>
                <p className="text-xs text-zinc-300">
                  Leads: {outcomeOverview.summary.lead_count}
                </p>
              </div>

              <div className="space-y-2">
                <p className="text-sm text-white">Recent CTA activity</p>
                {outcomeOverview.recent_cta_events.length === 0 ? (
                  <p className="text-xs text-zinc-500">No CTA events yet.</p>
                ) : (
                  outcomeOverview.recent_cta_events.slice(0, 20).map((event) => (
                    <div
                      key={event.id}
                      className="rounded-md border border-white/10 bg-white/5 p-2.5"
                    >
                      <p className="text-xs text-zinc-200">
                        {event.event_type} • {event.cta_type}
                      </p>
                      <p className="text-xs text-zinc-400 truncate">
                        {event.cta_label || "No label"}
                      </p>
                      <p className="text-xs text-zinc-500">
                        {event.created_at || "Unknown time"}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card className={`border-white/5 bg-[#0A0A0E] ${showInternalAdminPanels ? "" : "hidden"}`}>
        <CardHeader>
          <CardTitle className="text-base font-medium text-white">
            Outcome performance
          </CardTitle>
          <CardDescription>
            Lightweight funnel and CTA performance metrics by workspace.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!canManageSmtp ? (
            <p className="text-sm text-zinc-500">
              Only workspace owner/admin can view outcome metrics.
            </p>
          ) : (
            <>
              <div className="flex items-center gap-2">
                {(["7d", "30d", "all"] as const).map((range) => (
                  <Button
                    key={range}
                    type="button"
                    variant="ghost"
                    className={`border ${
                      metricsRange === range
                        ? "border-white/30 bg-white/10 text-white"
                        : "border-white/10 text-zinc-400"
                    }`}
                    onClick={() => setMetricsRange(range)}
                    disabled={loadingOutcomeMetrics}
                  >
                    {range === "7d" ? "Last 7 days" : range === "30d" ? "Last 30 days" : "All time"}
                  </Button>
                ))}
              </div>

              {loadingOutcomeMetrics ? (
                <p className="text-sm text-zinc-400">Loading performance metrics...</p>
              ) : !outcomeMetrics ? (
                <p className="text-sm text-zinc-500">Metrics not available.</p>
              ) : (
                <>
                  <div className="grid gap-3 md:grid-cols-3">
                    <div className="rounded-md border border-white/10 bg-white/5 p-3">
                      <p className="text-xs text-zinc-400">CTA shown</p>
                      <p className="text-lg text-white font-semibold">
                        {outcomeMetrics.cta_shown_count}
                      </p>
                    </div>
                    <div className="rounded-md border border-white/10 bg-white/5 p-3">
                      <p className="text-xs text-zinc-400">CTA clicked</p>
                      <p className="text-lg text-white font-semibold">
                        {outcomeMetrics.cta_clicked_count}
                      </p>
                    </div>
                    <div className="rounded-md border border-white/10 bg-white/5 p-3">
                      <p className="text-xs text-zinc-400">CTR</p>
                      <p className="text-lg text-white font-semibold">
                        {outcomeMetrics.click_through_rate}%
                      </p>
                    </div>
                    <div className="rounded-md border border-white/10 bg-white/5 p-3">
                      <p className="text-xs text-zinc-400">Leads created</p>
                      <p className="text-lg text-white font-semibold">
                        {outcomeMetrics.lead_created_count}
                      </p>
                    </div>
                    <div className="rounded-md border border-white/10 bg-white/5 p-3">
                      <p className="text-xs text-zinc-400">Leads sent</p>
                      <p className="text-lg text-emerald-300 font-semibold">
                        {outcomeMetrics.lead_sent_count}
                      </p>
                    </div>
                    <div className="rounded-md border border-white/10 bg-white/5 p-3">
                      <p className="text-xs text-zinc-400">Leads failed</p>
                      <p className="text-lg text-red-300 font-semibold">
                        {outcomeMetrics.lead_failed_count}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-md border border-white/10 bg-white/5 p-3">
                    <p className="text-sm text-white">Simple funnel</p>
                    <p className="text-xs text-zinc-300 mt-1">
                      CTA shown ({outcomeMetrics.funnel.cta_shown}) {"->"} CTA clicked (
                      {outcomeMetrics.funnel.cta_clicked}) {"->"} lead created (
                      {outcomeMetrics.funnel.lead_created}) {"->"} lead sent (
                      {outcomeMetrics.funnel.lead_sent})
                    </p>
                    <p className="text-xs text-zinc-400 mt-2">
                      Lead conversion from CTA clicks:{" "}
                      {outcomeMetrics.lead_conversion_rate_from_cta}%
                    </p>
                  </div>

                  <div className="rounded-md border border-white/10 bg-white/5 p-3">
                    <p className="text-sm text-white">By outcome mode</p>
                    <div className="mt-2 space-y-1.5">
                      {outcomeMetrics.by_outcome_mode.map((row) => (
                        <p key={row.mode} className="text-xs text-zinc-300">
                          {row.mode}: shown {row.shown_count}, clicked {row.clicked_count}, CTR{" "}
                          {row.ctr}%
                        </p>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-md border border-white/10 bg-white/5 p-3">
                    <p className="text-sm text-white">By CTA type</p>
                    <div className="mt-2 space-y-1.5">
                      {outcomeMetrics.by_cta_type.map((row) => (
                        <p key={row.cta_type} className="text-xs text-zinc-300">
                          {row.cta_type}: shown {row.shown_count}, clicked {row.clicked_count}, CTR{" "}
                          {row.ctr}%
                        </p>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-md border border-white/10 bg-white/5 p-3">
                    <p className="text-sm text-white">Top CTA labels</p>
                    {outcomeMetrics.top_performing_cta_label ? (
                      <p className="text-xs text-emerald-300 mt-2">
                        Best CTR: {outcomeMetrics.top_performing_cta_label.label} (
                        {outcomeMetrics.top_performing_cta_label.ctr}%)
                      </p>
                    ) : null}
                    {outcomeMetrics.weakest_cta_label ? (
                      <p className="text-xs text-amber-300">
                        Weakest CTR: {outcomeMetrics.weakest_cta_label.label} (
                        {outcomeMetrics.weakest_cta_label.ctr}%)
                      </p>
                    ) : null}
                    {outcomeMetrics.top_cta_labels.length === 0 ? (
                      <p className="text-xs text-zinc-500 mt-2">No CTA labels tracked yet.</p>
                    ) : (
                      <div className="mt-2 space-y-1.5">
                        {outcomeMetrics.top_cta_labels.map((row) => (
                          <p key={row.label} className="text-xs text-zinc-300 truncate">
                            {row.label}: shown {row.shown_count}, clicked {row.clicked_count}, CTR{" "}
                            {row.ctr}%
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <Card className={`border-white/5 bg-[#0A0A0E] ${showInternalAdminPanels ? "" : "hidden"}`}>
        <CardHeader>
          <CardTitle className="text-base font-medium text-white">CTA experiment</CardTitle>
          <CardDescription>
            Deterministic primary vs secondary CTA label comparison.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {!canManageSmtp ? (
            <p className="text-sm text-zinc-500">
              Only workspace owner/admin can view CTA experiments.
            </p>
          ) : !outcomeOverview ? (
            <p className="text-sm text-zinc-500">Outcome overview not available.</p>
          ) : !outcomeOverview.outcome.cta_secondary_label ? (
            <p className="text-sm text-zinc-400">
              Add a secondary CTA label to activate lightweight experiment view.
            </p>
          ) : loadingOutcomeMetrics || !outcomeMetrics ? (
            <p className="text-sm text-zinc-400">Loading CTA experiment metrics...</p>
          ) : (
            <>
              <div className="rounded-md border border-white/10 bg-white/5 p-3">
                <p className="text-xs text-zinc-400">Primary label</p>
                <p className="text-sm text-white mt-1">
                  {outcomeOverview.outcome.cta_label || "n/a"}
                </p>
                <p className="text-xs text-zinc-400 mt-2">Secondary label</p>
                <p className="text-sm text-white mt-1">
                  {outcomeOverview.outcome.cta_secondary_label || "n/a"}
                </p>
              </div>

              <div className="rounded-md border border-white/10 bg-white/5 p-3 space-y-1.5">
                {outcomeMetrics.cta_variant_breakdown.map((row) => (
                  <p key={row.variant} className="text-xs text-zinc-300">
                    {row.variant}: shown {row.shown_count}, clicked {row.clicked_count}, CTR{" "}
                    {row.ctr}%
                    {typeof row.lead_created_count === "number"
                      ? `, leads ${row.lead_created_count}`
                      : ""}
                  </p>
                ))}
              </div>

              <div className="rounded-md border border-white/10 bg-white/5 p-3">
                {outcomeMetrics.cta_variant_winner?.status === "winner" ? (
                  <p className="text-sm text-emerald-300">
                    Winner: {outcomeMetrics.cta_variant_winner.winnerVariant}
                  </p>
                ) : (
                  <p className="text-sm text-zinc-300">
                    Winner: not enough data
                    {outcomeMetrics.cta_variant_winner?.reason
                      ? ` (${outcomeMetrics.cta_variant_winner.reason})`
                      : ""}
                  </p>
                )}
              </div>

              <Button
                type="button"
                onClick={() => void handlePromoteCtaWinner()}
                disabled={
                  promotingWinner ||
                  outcomeMetrics.cta_variant_winner?.status !== "winner" ||
                  outcomeMetrics.cta_variant_winner?.winnerVariant !== "secondary"
                }
              >
                {promotingWinner ? "Promoting..." : "Use winner as primary"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>

      <Card className={`border-white/5 bg-[#0A0A0E] ${showInternalAdminPanels ? "" : "hidden"}`}>
        <CardHeader>
          <CardTitle className="text-base font-medium text-white">
            Recommendations
          </CardTitle>
          <CardDescription>
            Rule-based optimization suggestions from current outcome data.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5">
          {!canManageSmtp ? (
            <p className="text-sm text-zinc-500">
              Only workspace owner/admin can view recommendations.
            </p>
          ) : recommendations.length === 0 ? (
            <p className="text-sm text-zinc-400">
              No immediate recommendations. Current setup looks healthy.
            </p>
          ) : (
            recommendations.slice(0, 5).map((rec) => (
              <div key={rec.id} className="rounded-md border border-white/10 bg-white/5 p-3">
                <p
                  className={`text-xs uppercase tracking-wide ${
                    rec.level === "warning"
                      ? "text-red-300"
                      : rec.level === "opportunity"
                      ? "text-amber-300"
                      : "text-zinc-400"
                  }`}
                >
                  {rec.level}
                </p>
                <p className="text-sm text-white mt-1">{rec.title}</p>
                <p className="text-xs text-zinc-300 mt-1">{rec.message}</p>
                {rec.action ? (
                  <p className="text-xs text-zinc-400 mt-1">Action: {rec.action}</p>
                ) : null}
              </div>
            ))
          )}
        </CardContent>
      </Card>

      {/* BILLING */}
      <Card
        className={`relative overflow-hidden border-white/5 bg-gradient-to-br from-[#0A0A0E] via-[#10101a] to-[#151525] ${
          showBillingSection ? "" : "hidden"
        }`}
      >
        {process.env.NODE_ENV !== "production" && (
          <div className="px-6 pt-4 text-xs text-zinc-400">
            Active workspace org id: {activeWorkspaceOrgId || "n/a"} | Billing row
            org id: {billing.billing_row_organization_id || "n/a"} | Plan:{" "}
            {billing.plan || "n/a"} | Status: {billing.subscription_status || "n/a"}
          </div>
        )}
        {canUsePro && (
          <div
            className="absolute -top-24 -right-24 w-64 h-64 blur-3xl rounded-full pointer-events-none"
            style={{ background: `${BRAND}40` }}
          />
        )}

        <CardHeader>
          <CardTitle className="text-base font-medium text-white flex items-center justify-between">
            <span className="inline-flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-indigo-300" />
              {billingCopy.title}
            </span>
            <span
              className="px-3 py-1 text-xs rounded-full border"
              style={{
                backgroundColor: `${BRAND}15`,
                color: BRAND,
                borderColor: `${BRAND}40`,
              }}
            >
              {getPlanDisplayName(confirmedCurrentPlan || billing.plan)}
            </span>
          </CardTitle>

          <CardDescription>
            {billingCopy.description}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-6">
          <div className="rounded-2xl border border-white/10 bg-gradient-to-br from-[#151527] via-[#121220] to-[#0f0f17] p-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-wider text-zinc-500">
                  {billingCopy.currentPlan}
                </p>
                <p className="mt-1 text-2xl font-semibold text-white">
                  {getPlanDisplayName(confirmedCurrentPlan || billing.plan)}
                </p>
                <p className="mt-1 text-xs text-zinc-400">
                  {getStatusLabel() || billingCopy.notSubscribed}
                </p>
                {hasScheduledPlan ? (
                  <p className="mt-2 text-xs text-zinc-300">
                    {`Ajastettu vaihto: ${scheduledPlanLabel}${
                      scheduledPlanEffectiveLabel
                        ? ` (alkaa ${scheduledPlanEffectiveLabel})`
                        : " (alkaa seuraavalla laskutuskaudella)"
                    }`}
                  </p>
                ) : null}
              </div>
              <Sparkles className="h-5 w-5 text-indigo-300" />
            </div>

            {canUsePro ? (
              <div className="mt-4 rounded-xl border border-white/10 bg-black/20 px-4 py-3">
                <p className="text-sm text-white">
                  {`${billing.monthly_messages_used ?? 0} / ${
                    billing.monthly_message_limit ?? getMonthlyMessageLimitForPlan(billing.plan)
                  } ${billingCopy.messagesUsedThisMonth}`}
                </p>
                <div className="mt-2 h-2 w-full rounded-full bg-white/10">
                  <div
                    className="h-2 rounded-full bg-indigo-500"
                    style={{ width: `${Math.min(100, billing.monthly_messages_usage_percent ?? 0)}%` }}
                  />
                </div>
                <p className="mt-2 text-xs text-zinc-400">
                  {billing.monthly_messages_remaining ?? 0} {billingCopy.remaining}
                </p>
              </div>
            ) : (
              <p className="mt-4 text-sm text-zinc-300">
                {billingFlowState === "paid_inactive"
                  ? billingCopy.paidInactiveHint
                  : billingCopy.choosePlanUnlock}
              </p>
            )}
          </div>

          {billingFlowState === "paid_inactive" ? (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
              <p className="text-xs text-amber-200">
                {billingCopy.paidInactiveBanner}
              </p>
            </div>
          ) : null}

          {showSoftUsageWarning ? (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
              <p className="text-xs text-amber-200">
                {billingCopy.softLimitWarning}
              </p>
            </div>
          ) : null}

          {showHardUsageWarning ? (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 space-y-2">
              <p className="text-xs text-red-200">
                {billingCopy.hardLimitWarning}
              </p>
              <Button
                className="w-full text-white shadow-lg transition-all"
                style={{
                  background: `linear-gradient(90deg, ${BRAND}, #5b3ef0)`,
                  boxShadow: `0 10px 30px ${BRAND}40`,
                }}
                onClick={() => openPlanConfirmModal("pro")}
                disabled={!canManageBilling}
              >
                {canManageBilling
                  ? billingFlowState === "no_plan"
                    ? billingCopy.actions.choosePlan
                    : billingCopy.actions.upgradeToPro
                  : billingCopy.actions.currentPlan}
              </Button>
            </div>
          ) : null}

          {hasDuplicateActiveSubscriptions && canManageBilling ? (
            <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3">
              <p className="text-xs text-amber-100">
                Tällä työtilalla on useampi aktiivinen Stripe-tilaus. Tarkista laskutus heti, jotta päällekkäisiä veloituksia ei synny.
              </p>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            {paidPlans.map((plan) => {
              const isMostPopular = plan.key === "growth";
              const isCurrent = isCurrentPlan(plan.key, currentNormalizedPlan);
              const actionLabel = getPlanActionLabel(plan.key, currentNormalizedPlan);
              const isLoadingThisPlan = loadingPlanAction === plan.key;
              return (
                <div
                  key={plan.key}
                  className={`rounded-2xl border p-4 transition-all flex min-h-[270px] flex-col ${
                    isCurrent
                      ? "border-emerald-400/40 bg-emerald-500/10"
                      : "border-white/10 bg-white/[0.02] hover:border-white/20"
                  } ${isMostPopular ? "shadow-[0_0_0_1px_rgba(129,101,255,0.22),0_16px_36px_rgba(80,56,170,0.22)]" : ""}`}
                >
                  <div className="mb-2 flex items-start justify-between gap-2">
                    <p className="text-base font-semibold text-white">{plan.label}</p>
                    {isMostPopular ? (
                      <span className="rounded-full border border-indigo-400/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-indigo-200">
                        {billingCopy.mostPopular}
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xl font-semibold text-white">{plan.priceEur} EUR</p>
                  <p className="text-xs text-zinc-400">{billingCopy.vatPerMonth}</p>
                  <p className="mt-1 text-sm text-zinc-200">
                    {plan.monthlyMessageLimit.toLocaleString()} {billingCopy.messagesPerMonth}
                  </p>
                  <p className="mt-2 min-h-10 text-xs text-zinc-400">{planDescriptions[plan.key]}</p>
                  <div className="mt-auto pt-3">
                    {isCurrent ? (
                      <div className="inline-flex items-center gap-1 rounded-full border border-emerald-400/40 bg-emerald-500/10 px-2.5 py-1 text-xs text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        {billingCopy.actions.currentPlan}
                      </div>
                    ) : (
                      <Button
                        type="button"
                        className="w-full text-white"
                        style={{
                          background: `linear-gradient(90deg, ${BRAND}, #5b3ef0)`,
                        }}
                        onClick={() => openPlanConfirmModal(plan.key)}
                        disabled={!canManageBilling || loadingPlanAction !== null}
                      >
                        {isLoadingThisPlan ? t.common.redirecting : actionLabel}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {canOpenBillingPortal ? (
            <Button
              className="w-full border border-white/10 bg-white/5 hover:bg-white/10 text-white"
              onClick={handleManageSubscription}
              disabled={!canManageBilling || isOpeningPortal || loadingPlanAction !== null}
            >
              {isOpeningPortal
                ? billingCopy.actions.openingPortal
                : billingCopy.actions.manageSubscription}
            </Button>
          ) : (
            <p className="text-xs text-zinc-500">
              {billingCopy.portalUnavailable}
            </p>
          )}
          {checkoutError ? (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2">
              <p className="text-xs text-red-200">{checkoutError}</p>
            </div>
          ) : null}
          {planSwitchInfo ? (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2">
              <p className="text-xs text-emerald-100">{planSwitchInfo}</p>
            </div>
          ) : null}
          {portalError ? (
            <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2">
              <p className="text-xs text-amber-100">{portalError}</p>
            </div>
          ) : null}
          {!canManageBilling ? (
            <p className="text-xs text-zinc-500">
              {billingCopy.ownerAdminOnly}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Dialog
        open={isPlanConfirmModalOpen}
        onOpenChange={(open) => {
          if (loadingPlanAction) return;
          setIsPlanConfirmModalOpen(open);
          if (!open) setPendingTargetPlan(null);
        }}
      >
        <DialogContent className="sm:max-w-md bg-[#0E0E12] border-white/10 text-zinc-100">
          <DialogHeader>
            <DialogTitle>{billingCopy.confirmPlanChangeTitle}</DialogTitle>
            <DialogDescription className="text-zinc-300">
              {pendingPlanMeta
                ? (() => {
                    const currentRank = planRank[currentNormalizedPlan as BillingPlanKey] ?? 0;
                    const nextRank = planRank[pendingPlanMeta.key] ?? 0;
                    const template =
                      nextRank > currentRank
                        ? billingCopy.confirmPlanChangeDescriptionUpgrade
                        : billingCopy.confirmPlanChangeDescriptionDowngrade;
                    return template.replace("{plan}", pendingPlanMeta.label);
                  })()
                : ""}
            </DialogDescription>
          </DialogHeader>
          {pendingPlanMeta ? (
            <p className="text-sm text-zinc-200">
              {billingCopy.confirmPlanChangePriceLabel}: {pendingPlanMeta.priceEur} EUR{" "}
              {billingCopy.vatPerMonth}
            </p>
          ) : null}
          <DialogFooter className="sm:justify-end">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setIsPlanConfirmModalOpen(false);
                setPendingTargetPlan(null);
              }}
              disabled={loadingPlanAction !== null}
            >
              {billingCopy.cancelButton}
            </Button>
            <Button
              type="button"
              className="text-white"
              style={{
                background: `linear-gradient(90deg, ${BRAND}, #5b3ef0)`,
              }}
              onClick={() => void handleConfirmPlanSwitch()}
              disabled={loadingPlanAction !== null || !pendingTargetPlan}
            >
              {billingCopy.continueButton}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* LOGOUT */}
      <Card className="border-white/5 bg-[#0A0A0E]">
        <CardContent className="p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-white font-medium">
                {t.settings.session.signOutTitle}
              </p>
              <p className="text-xs text-zinc-500 mt-1">
                {t.settings.session.signOutDescription}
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
              {isLoggingOut
                ? t.settings.session.signingOut
                : t.settings.session.signOutButton}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Dialog
        open={isDeleteWorkspaceModalOpen}
        onOpenChange={(open) => {
          if (isDeletingWorkspace) return;
          setIsDeleteWorkspaceModalOpen(open);
          if (!open) setWorkspaceDeleteError("");
        }}
      >
        <DialogContent
          showCloseButton={!isDeletingWorkspace}
          className="sm:max-w-md bg-[#0E0E12] border-white/10 text-zinc-100 p-0 overflow-hidden gap-0"
        >
          <DialogHeader className="px-6 pt-6 pb-3">
            <DialogTitle className="text-base font-semibold text-red-200">
              Delete workspace
            </DialogTitle>
            <DialogDescription className="text-sm text-zinc-400">
              This will remove the workspace and all related data access. This action
              cannot be undone.
            </DialogDescription>
          </DialogHeader>

          <div className="px-6 pb-5 space-y-3">
            <div className="rounded-md border border-red-500/20 bg-red-500/5 px-3 py-2.5 text-xs text-zinc-300">
              <span className="text-red-300">Workspace:</span>{" "}
              <span className="font-medium text-zinc-100">
                {activeWorkspaceName || activeWorkspaceOrgId || "Current workspace"}
              </span>
            </div>
            {!isActiveWorkspaceDeletable ? (
              <p className="text-xs text-red-300">
                You can only delete a workspace after its paid subscription has fully
                ended.
              </p>
            ) : null}
            {workspaceDeleteError ? (
              <p className="text-xs text-red-300">{workspaceDeleteError}</p>
            ) : null}
          </div>

          <DialogFooter className="px-6 py-4 border-t border-white/5 bg-black/20 sm:justify-end">
            <button
              type="button"
              onClick={() => setIsDeleteWorkspaceModalOpen(false)}
              disabled={isDeletingWorkspace}
              className="rounded-md px-3.5 py-2 text-sm text-zinc-400 hover:text-white hover:bg-white/5 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleDeleteWorkspace()}
              disabled={isDeletingWorkspace || !isActiveWorkspaceDeletable}
              className="inline-flex items-center justify-center gap-2 rounded-md border border-red-500/40 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-200 hover:bg-red-500/20 disabled:opacity-60"
            >
              {isDeletingWorkspace ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Deleting...
                </>
              ) : (
                "Delete workspace"
              )}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default SettingPage;