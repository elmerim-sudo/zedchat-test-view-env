"use client";

import { useDashboardI18n } from "@/components/dashboard/dashboard-i18n-provider";
import EmbedCodeConfig from "@/components/dashboard/chatbot/embedCodeConfig";
import { PremiumFeatureOverlay } from "@/modules/billing/ui/components/PremiumFeatureOverlay";
import { Button } from "@/components/ui/button";
import { Bot, CheckCircle2, ChevronDown, Settings2, Upload, Trash2 } from "lucide-react";
import Link from "next/link";
import { isActiveWorkspacePro, type WorkspaceBillingState } from "@/lib/billing-access";
import { logBillingTrace } from "@/lib/billing-trace";
import {
  DEFAULT_BRANDING_ENABLED,
  DEFAULT_BRANDING_OPEN_IN_NEW_TAB,
  DEFAULT_BRANDING_TEXT,
  DEFAULT_BRANDING_URL,
} from "@/lib/widget-branding";
import { safeReadResponseJson } from "@/lib/fetch-json";
import { isValidEmailBasic } from "@/lib/email-basic";
import { useFileDrop } from "@/hooks/use-file-drop";
import {
  nextCtaLabelAfterModeChange,
  OUTCOME_CTA_DEFAULTS,
  type OutcomeModeWithCta,
} from "@/lib/outcome-cta-defaults";
import { resolveWidgetCtaUrl } from "@/lib/widget-cta-url";
import React, { useEffect, useRef, useState } from "react";

interface ChatBotMetadata {
  id: string;
  organization_id?: string;
  user_email: string;
  color: string;
  welcome_message: string;
  created_at: string;
  source_ids: string[];
  language?: "fi" | "en" | "fr" | "sv" | "de" | "es" | "pt" | string;
  branding_enabled?: boolean;
  branding_text?: string;
  branding_url?: string;
  branding_open_in_new_tab?: boolean;
  bot_avatar_url?: string | null;
  bot_avatar_path?: string | null;
  sales_outcome_enabled?: boolean;
  sales_outcome_mode?: "none" | "lead" | "product" | "booking" | string;
  sales_profile_json?: string | null;
}

type WidgetLang = "fi" | "en" | "fr" | "sv" | "de" | "es" | "pt";

const SUPPORTED_WIDGET_LANGS: WidgetLang[] = ["fi", "en", "fr", "sv", "de", "es", "pt"];

function toWidgetLang(value: string | null | undefined): WidgetLang {
  const normalized = String(value || "").trim().toLowerCase() as WidgetLang;
  return SUPPORTED_WIDGET_LANGS.includes(normalized) ? normalized : "fi";
}

type LeadDeliveryInfoPayload = {
  delivery_method: "account_smtp" | "workspace_smtp" | "zedchat_default" | "none";
  summary: string;
  detail: string;
};

const BRAND_PRESET_COLORS = ["#4F46E5", "#2563EB", "#059669", "#E11D48", "#EA580C", "#000000", "#7A5BF8"];

function normalizeHexColor(value: string): string {
  const trimmed = value.trim().toUpperCase();
  if (!trimmed.startsWith("#")) return `#${trimmed}`;
  return trimmed;
}

function isValidHexColor(value: string): boolean {
  return /^#[0-9A-F]{6}$/.test(value);
}

const ChatbotPage = () => {
  const { dictionary: d } = useDashboardI18n();
  const c = d.dashboard.chatbot;
  const [metadata, setMetadata] = useState<ChatBotMetadata | null>(null);
  const [loading, setLoading] = useState(true);
  const [billingState, setBillingState] = useState<WorkspaceBillingState>({
    plan: "free",
  });
  const [isLoadingPlan, setIsLoadingPlan] = useState(true);

  const [primaryColor, setPrimaryColor] = useState("#4f46e5");
  const [customColorInput, setCustomColorInput] = useState("#4F46E5");
  const [welcomeMessage, setWelcomeMessage] = useState("");
  const [brandingEnabled, setBrandingEnabled] = useState(DEFAULT_BRANDING_ENABLED);
  const [brandingText, setBrandingText] = useState(DEFAULT_BRANDING_TEXT);
  const [brandingUrl, setBrandingUrl] = useState(DEFAULT_BRANDING_URL);
  const [brandingOpenInNewTab, setBrandingOpenInNewTab] = useState(
    DEFAULT_BRANDING_OPEN_IN_NEW_TAB
  );
  const [isSaving, setIsSaving] = useState(false);
  const [widgetLanguage, setWidgetLanguage] = useState<WidgetLang>("fi");
  const [isSavingLanguage, setIsSavingLanguage] = useState(false);
  const [languageSaveStatus, setLanguageSaveStatus] = useState<"idle" | "success" | "error">("idle");
  const [botAvatarUrl, setBotAvatarUrl] = useState<string | null>(null);
  const [botAvatarPath, setBotAvatarPath] = useState<string | null>(null);
  const [salesOutcomeEnabled, setSalesOutcomeEnabled] = useState(false);
  const [salesOutcomeMode, setSalesOutcomeMode] = useState<"none" | "lead" | "booking">(
    "none"
  );
  const [leadDestinationEmail, setLeadDestinationEmail] = useState("");
  const [leadMagnet, setLeadMagnet] = useState("");
  const [targetAudience, setTargetAudience] = useState("");
  const [mainOutcome, setMainOutcome] = useState("");
  const [ctaLabel, setCtaLabel] = useState("");
  const [ctaUrl, setCtaUrl] = useState("");
  const [leadQuestionsEnabled, setLeadQuestionsEnabled] = useState(false);
  const [leadQuestion1, setLeadQuestion1] = useState("");
  const [leadQuestion2, setLeadQuestion2] = useState("");
  const [leadQuestion3, setLeadQuestion3] = useState("");
  const [leadDeliveryInfo, setLeadDeliveryInfo] = useState<LeadDeliveryInfoPayload | null>(
    null
  );
  const [leadDeliveryLoading, setLeadDeliveryLoading] = useState(true);
  const [productBookingAdvancedOpen, setProductBookingAdvancedOpen] = useState(false);
  const prevSalesOutcomeModeRef = useRef<"none" | "lead" | "booking" | null>(null);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [isRemovingAvatar, setIsRemovingAvatar] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [metaRes, meRes] = await Promise.all([
          fetch("/api/chatbot/metadata/fetch"),
          fetch("/api/me", { cache: "no-store" }),
        ]);

        const metaParsed = await safeReadResponseJson<any>(
          metaRes,
          "/api/chatbot/metadata/fetch"
        );
        const meParsed = await safeReadResponseJson<WorkspaceBillingState>(
          meRes,
          "/api/me"
        );
        const metaData = metaParsed.data || null;
        const meData = meParsed.data || null;

        if ((!metaParsed.ok || !metaData) && process.env.NODE_ENV !== "production") {
          const apiError =
            typeof metaData?.error === "string"
              ? metaData.error
              : typeof metaData?.message === "string"
              ? metaData.message
              : "Metadata response was empty or invalid JSON";
          console.error("[CHATBOT] Failed to load metadata", {
            endpoint: "/api/chatbot/metadata/fetch",
            status: metaParsed.status,
            reason: metaParsed.reason,
            error: apiError,
            raw: metaParsed.raw.slice(0, 500),
          });
        }
        if ((!meParsed.ok || !meData) && process.env.NODE_ENV !== "production") {
          console.error("[CHATBOT] Failed to load plan", {
            endpoint: "/api/me",
            status: meParsed.status,
            raw: meParsed.raw.slice(0, 500),
          });
        }

        const resolvedBilling: WorkspaceBillingState = {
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
        };
        setBillingState(resolvedBilling);
        logBillingTrace("chatbot-fetch", {
          activeOrganizationIdUI: resolvedBilling.organization_id ?? null,
          checkoutOrganizationId: null,
          webhookUpdatedOrganizationId: null,
          apiMeOrganizationId: resolvedBilling.organization_id ?? null,
          apiWorkspacesActiveOrganizationId: null,
          can_use_pro_features: resolvedBilling.can_use_pro_features ?? null,
          canUsePro: isActiveWorkspacePro(resolvedBilling),
        });
        setMetadata(metaParsed.ok && metaData?.id ? metaData : null);
        setWidgetLanguage(toWidgetLang(metaData?.language));

        if (metaParsed.ok && metaData) {
          const initialColor = normalizeHexColor(metaData.color || "#4f46e5");
          setPrimaryColor(initialColor);
          setCustomColorInput(initialColor);
          setWelcomeMessage(
            metaData.welcome_message || c.welcomePlaceholder
          );
          setBrandingEnabled(
            typeof metaData.branding_enabled === "boolean"
              ? metaData.branding_enabled
              : DEFAULT_BRANDING_ENABLED
          );
          setBrandingText(metaData.branding_text || DEFAULT_BRANDING_TEXT);
          setBrandingUrl(metaData.branding_url || DEFAULT_BRANDING_URL);
          setBrandingOpenInNewTab(
            typeof metaData.branding_open_in_new_tab === "boolean"
              ? metaData.branding_open_in_new_tab
              : DEFAULT_BRANDING_OPEN_IN_NEW_TAB
          );
          setBotAvatarUrl(metaData.bot_avatar_url || null);
          setBotAvatarPath(metaData.bot_avatar_path || null);
          setSalesOutcomeEnabled(
            typeof metaData.sales_outcome_enabled === "boolean"
              ? metaData.sales_outcome_enabled
              : false
          );
          const rawMode = String(metaData.sales_outcome_mode || "none")
            .trim()
            .toLowerCase();
          setSalesOutcomeMode(
            rawMode === "lead" || rawMode === "booking"
              ? rawMode
              : "none"
          );
          let profile: Record<string, any> = {};
          if (typeof metaData.sales_profile_json === "string") {
            try {
              profile = JSON.parse(metaData.sales_profile_json);
            } catch {
              profile = {};
            }
          }
          setLeadDestinationEmail(
            String(profile.leadDestinationEmail || profile.lead_destination_email || "")
          );
          setLeadMagnet(String(profile.leadMagnet || profile.lead_magnet || ""));
          setTargetAudience(String(profile.targetAudience || profile.target_audience || ""));
          setMainOutcome(String(profile.mainOutcome || profile.main_outcome || ""));
          const loadedCta = String(
            profile.callToActionLabel ||
              profile.call_to_action_label ||
              profile.ctaLabel ||
              ""
          );
          const loadedUrl = String(
            profile.callToActionUrl || profile.call_to_action_url || profile.ctaUrl || ""
          );
          const modeNorm =
            rawMode === "lead" || rawMode === "booking" ? rawMode : "none";
          const outcomeOn =
            typeof metaData.sales_outcome_enabled === "boolean"
              ? metaData.sales_outcome_enabled
              : false;
          if (modeNorm === "lead") {
            setCtaLabel("");
            setCtaUrl("");
          } else if (
            outcomeOn &&
            modeNorm !== "none" &&
            !loadedCta.trim()
          ) {
            setCtaLabel(OUTCOME_CTA_DEFAULTS[modeNorm as OutcomeModeWithCta]);
            setCtaUrl(loadedUrl);
          } else {
            setCtaLabel(loadedCta);
            setCtaUrl(loadedUrl);
          }
          setLeadQuestionsEnabled(
            Boolean(profile.leadQuestionsEnabled ?? profile.lead_questions_enabled)
          );
          const lqRaw = profile.leadQuestions ?? profile.lead_questions;
          const lqArr = Array.isArray(lqRaw) ? lqRaw : [];
          const labelById = (id: string) => {
            const row = lqArr.find(
              (x: { id?: string }) => String((x as { id?: string })?.id || "") === id
            ) as { label?: string } | undefined;
            return String(row?.label ?? "").trim();
          };
          setLeadQuestion1(labelById("q1"));
          setLeadQuestion2(labelById("q2"));
          setLeadQuestion3(labelById("q3"));
        }

      } catch (error) {
        console.error("Error fetching data:", error);
      } finally {
        setLoading(false);
        setIsLoadingPlan(false);
      }
    };

    fetchData();
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLeadDeliveryLoading(true);
      try {
        const leadRes = await fetch("/api/outcome/lead-delivery-info", {
          cache: "no-store",
        });
        const leadParsed = await safeReadResponseJson<LeadDeliveryInfoPayload>(
          leadRes,
          "/api/outcome/lead-delivery-info"
        );
        if (cancelled) return;
        if (leadParsed.ok && leadParsed.data) {
          setLeadDeliveryInfo(leadParsed.data);
        }
      } catch {
        if (!cancelled) {
          setLeadDeliveryInfo(null);
        }
      } finally {
        if (!cancelled) setLeadDeliveryLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    setProductBookingAdvancedOpen(false);
  }, [salesOutcomeMode]);

  useEffect(() => {
    if (!salesOutcomeEnabled || salesOutcomeMode === "none") {
      prevSalesOutcomeModeRef.current = salesOutcomeMode;
      return;
    }
    const prev = prevSalesOutcomeModeRef.current;
    prevSalesOutcomeModeRef.current = salesOutcomeMode;
    if (prev === null) {
      return;
    }
    if (prev === salesOutcomeMode) return;
    if (salesOutcomeMode === "lead") {
      setCtaLabel("");
      setCtaUrl("");
    } else {
      setCtaLabel((current) =>
        nextCtaLabelAfterModeChange(prev, salesOutcomeMode, current)
      );
    }
  }, [salesOutcomeMode, salesOutcomeEnabled]);

  const handleSave = async () => {
    const outcomeFieldsActive =
      salesOutcomeEnabled && salesOutcomeMode !== "none";
    if (outcomeFieldsActive && salesOutcomeMode === "lead") {
      if (!leadDestinationEmail.trim()) {
        return;
      }
      if (!isValidEmailBasic(leadDestinationEmail)) {
        return;
      }
    }

    setIsSaving(true);

    try {
      const saveBody: Record<string, unknown> = {
        color: primaryColor,
        welcome_message: welcomeMessage,
        branding_enabled: brandingEnabled,
        branding_text: brandingText,
        branding_url: brandingUrl,
        branding_open_in_new_tab: brandingOpenInNewTab,
        sales_outcome_enabled: salesOutcomeEnabled,
        sales_outcome_mode: salesOutcomeMode,
      };
      if (outcomeFieldsActive) {
        if (salesOutcomeMode === "lead") {
          saveBody.lead_destination_email = leadDestinationEmail;
          saveBody.lead_magnet = leadMagnet;
          saveBody.target_audience = targetAudience;
          saveBody.main_outcome = mainOutcome;
          saveBody.cta_label = "";
          saveBody.cta_url = "";
          saveBody.lead_questions_enabled = leadQuestionsEnabled;
          const lead_questions = [
            { id: "q1", label: leadQuestion1.trim(), enabled: true },
            { id: "q2", label: leadQuestion2.trim(), enabled: true },
            { id: "q3", label: leadQuestion3.trim(), enabled: true },
          ].filter((q) => q.label.length > 0);
          saveBody.lead_questions = lead_questions;
        } else if (salesOutcomeMode === "booking") {
          saveBody.target_audience = targetAudience;
          saveBody.main_outcome = mainOutcome;
          saveBody.cta_label = ctaLabel;
          saveBody.cta_url = ctaUrl;
        }
      }

      const res = await fetch("/api/chatbot/metadata/update", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(saveBody),
      });

      if (res.ok) {
        const updated = await res.json();
        setMetadata((prev) => (prev ? { ...prev, ...updated } : updated));
        if (outcomeFieldsActive && salesOutcomeMode === "lead") {
          setCtaLabel("");
          setCtaUrl("");
        }
      }
    } catch (error) {
      console.error("Failed to save:", error);
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveWidgetLanguage = async () => {
    if (!metadata?.id) return;
    setIsSavingLanguage(true);
    setLanguageSaveStatus("idle");

    try {
      const res = await fetch(`/api/widgets/${metadata.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language: widgetLanguage }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setLanguageSaveStatus("error");
        console.error("Failed to save widget language:", data?.error || res.statusText);
        return;
      }

      setMetadata((prev) =>
        prev ? { ...prev, language: data.language || widgetLanguage } : prev
      );
      setLanguageSaveStatus("success");
      setTimeout(() => setLanguageSaveStatus("idle"), 3000);
    } catch (error) {
      setLanguageSaveStatus("error");
      console.error("Failed to save widget language:", error);
    } finally {
      setIsSavingLanguage(false);
    }
  };

  const uploadAvatarFile = async (file: File) => {
    if (!file) return;

    setIsUploadingAvatar(true);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/chatbot/avatar", {
        method: "POST",
        body: formData,
      });
      const parsed = await safeReadResponseJson<{
        bot_avatar_url?: string | null;
        bot_avatar_path?: string | null;
        error?: string;
      }>(res, "/api/chatbot/avatar");

      if (!parsed.ok || !parsed.data) {
        console.error("[CHATBOT AVATAR] Upload failed", {
          status: parsed.status,
          reason: parsed.reason,
          raw: parsed.raw.slice(0, 500),
        });
        return;
      }

      const avatarUrl = parsed.data.bot_avatar_url || null;
      const avatarPath = parsed.data.bot_avatar_path || null;
      setBotAvatarUrl(avatarUrl);
      setBotAvatarPath(avatarPath);
      setMetadata((prev) =>
        prev
          ? {
              ...prev,
              bot_avatar_url: avatarUrl,
              bot_avatar_path: avatarPath,
            }
          : prev
      );
    } catch (error) {
      console.error("[CHATBOT AVATAR] Upload crashed", error);
    } finally {
      setIsUploadingAvatar(false);
      if (avatarInputRef.current) avatarInputRef.current.value = "";
    }
  };

  const handleAvatarFileSelect = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadAvatarFile(file);
  };

  const avatarDrop = useFileDrop({
    onFilesSelected: (files) => {
      const first = files[0];
      if (!first) return;
      const isImage = /^image\/(png|jpeg|jpg|webp)$/i.test(first.type) || /\.(png|jpe?g|webp)$/i.test(first.name);
      if (!isImage) return;
      void uploadAvatarFile(first);
    },
    disabled: isUploadingAvatar || isRemovingAvatar,
  });

  const handleRemoveAvatar = async () => {
    if (isRemovingAvatar) return;
    setIsRemovingAvatar(true);
    try {
      const res = await fetch("/api/chatbot/avatar", {
        method: "DELETE",
      });
      const parsed = await safeReadResponseJson<{
        bot_avatar_url?: string | null;
        bot_avatar_path?: string | null;
      }>(res, "/api/chatbot/avatar");

      if (!parsed.ok) {
        console.error("[CHATBOT AVATAR] Remove failed", {
          status: parsed.status,
          reason: parsed.reason,
          raw: parsed.raw.slice(0, 500),
        });
        return;
      }

      setBotAvatarUrl(null);
      setBotAvatarPath(null);
      setMetadata((prev) =>
        prev
          ? {
              ...prev,
              bot_avatar_url: null,
              bot_avatar_path: null,
            }
          : prev
      );
    } catch (error) {
      console.error("[CHATBOT AVATAR] Remove crashed", error);
    } finally {
      setIsRemovingAvatar(false);
    }
  };

  const hasChanges = metadata
    ? normalizeHexColor(primaryColor) !== normalizeHexColor(metadata.color || "#4f46e5") ||
      welcomeMessage !==
        (metadata.welcome_message || c.welcomePlaceholder) ||
      brandingEnabled !==
        (typeof metadata.branding_enabled === "boolean"
          ? metadata.branding_enabled
          : DEFAULT_BRANDING_ENABLED) ||
      brandingText !== (metadata.branding_text || DEFAULT_BRANDING_TEXT) ||
      brandingUrl !== (metadata.branding_url || DEFAULT_BRANDING_URL) ||
      brandingOpenInNewTab !==
        (typeof metadata.branding_open_in_new_tab === "boolean"
          ? metadata.branding_open_in_new_tab
          : DEFAULT_BRANDING_OPEN_IN_NEW_TAB) ||
      salesOutcomeEnabled !==
        (typeof metadata.sales_outcome_enabled === "boolean"
          ? metadata.sales_outcome_enabled
          : false) ||
      salesOutcomeMode !==
        (() => {
          const m = String(metadata.sales_outcome_mode || "none").trim().toLowerCase();
          return m === "lead" || m === "booking" ? m : "none";
        })() ||
      (() => {
        let profile: Record<string, any> = {};
        if (typeof metadata.sales_profile_json === "string") {
          try {
            profile = JSON.parse(metadata.sales_profile_json);
          } catch {
            profile = {};
          }
        }
        const storedEmail = String(
          profile.leadDestinationEmail || profile.lead_destination_email || ""
        );
        const storedMagnet = String(profile.leadMagnet || profile.lead_magnet || "");
        const storedAudience = String(
          profile.targetAudience || profile.target_audience || ""
        );
        const storedMain = String(profile.mainOutcome || profile.main_outcome || "");
        const storedCta = String(
          profile.callToActionLabel ||
            profile.call_to_action_label ||
            profile.ctaLabel ||
            ""
        );
        const storedUrl = String(
          profile.callToActionUrl || profile.call_to_action_url || profile.ctaUrl || ""
        );
        const storedLqEnabled = Boolean(
          profile.leadQuestionsEnabled ?? profile.lead_questions_enabled
        );
        const lqRaw = profile.leadQuestions ?? profile.lead_questions;
        const lqArr = Array.isArray(lqRaw) ? lqRaw : [];
        const storedLabel = (id: string) => {
          const row = lqArr.find(
            (x: { id?: string }) => String((x as { id?: string })?.id || "") === id
          ) as { label?: string } | undefined;
          return String(row?.label ?? "").trim();
        };
        const lqChanged =
          leadQuestionsEnabled !== storedLqEnabled ||
          leadQuestion1.trim() !== storedLabel("q1") ||
          leadQuestion2.trim() !== storedLabel("q2") ||
          leadQuestion3.trim() !== storedLabel("q3");
        const ctaDirty =
          salesOutcomeMode === "lead"
            ? Boolean(storedCta.trim()) || Boolean(storedUrl.trim())
            : ctaLabel !== storedCta || ctaUrl !== storedUrl;
        return (
          leadDestinationEmail !== storedEmail ||
          leadMagnet !== storedMagnet ||
          targetAudience !== storedAudience ||
          mainOutcome !== storedMain ||
          ctaDirty ||
          lqChanged
        );
      })()
    : false;
  const normalizedPrimaryColor = normalizeHexColor(primaryColor);
  const normalizedCustomColorInput = normalizeHexColor(customColorInput);
  const customHexValid = isValidHexColor(normalizedCustomColorInput);
  const showCustomHexError = customColorInput.trim().length > 0 && !customHexValid;
  const isCustomColorActive = !BRAND_PRESET_COLORS.includes(normalizedPrimaryColor);

  const outcomeDetailVisible =
    salesOutcomeEnabled && salesOutcomeMode !== "none";
  const isLeadMode = salesOutcomeMode === "lead";
  const isBookingMode = salesOutcomeMode === "booking";
  const bookingUrlTrimmed = ctaUrl.trim();
  const bookingUrlResolved = resolveWidgetCtaUrl(bookingUrlTrimmed);
  const bookingUrlInvalid =
    outcomeDetailVisible &&
    isBookingMode &&
    Boolean(bookingUrlTrimmed) &&
    !bookingUrlResolved;

  const leadDestEmpty =
    outcomeDetailVisible && isLeadMode && !leadDestinationEmail.trim();
  const leadDestInvalid =
    outcomeDetailVisible &&
    isLeadMode &&
    Boolean(leadDestinationEmail.trim()) &&
    !isValidEmailBasic(leadDestinationEmail);

  const canUsePro = isActiveWorkspacePro(billingState);
  useEffect(() => {
    logBillingTrace("chatbot-overlay", {
      activeOrganizationIdUI: billingState.organization_id ?? null,
      checkoutOrganizationId: null,
      webhookUpdatedOrganizationId: null,
      apiMeOrganizationId: billingState.organization_id ?? null,
      apiWorkspacesActiveOrganizationId: null,
      can_use_pro_features: billingState.can_use_pro_features ?? null,
      canUsePro,
      plan: billingState.plan ?? null,
      subscription_status: billingState.subscription_status ?? null,
    });
  }, [
    billingState.organization_id,
    billingState.plan,
    billingState.subscription_status,
    billingState.can_use_pro_features,
    canUsePro,
  ]);

  if (loading || isLoadingPlan) {
    return (
      <div className="p-8 text-zinc-500">
        {c.loading}
      </div>
    );
  }

  const content = (
    <div className="p-6 md:p-8 space-y-8 max-w-6xl mx-auto animate-in fade-in duration-500">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold text-white tracking-tight">{c.pageTitle}</h1>
        <p className="text-sm text-zinc-400 mt-1">
          {c.pageSubtitle}
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/10 bg-[#0d0d14] px-3 py-2">
          <p className="text-[10px] uppercase tracking-wide text-zinc-500">{c.summaryWidgetLang}</p>
          <p className="text-sm text-white mt-1">{widgetLanguage.toUpperCase()}</p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#0d0d14] px-3 py-2">
          <p className="text-[10px] uppercase tracking-wide text-zinc-500">{c.summaryOutcomeMode}</p>
          <p className="text-sm text-white mt-1 capitalize">
            {salesOutcomeEnabled ? salesOutcomeMode : c.outcomeDisabled}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#0d0d14] px-3 py-2">
          <p className="text-[10px] uppercase tracking-wide text-zinc-500">{c.summaryWhiteLabel}</p>
          <p className="text-sm text-white mt-1">{brandingEnabled ? c.whiteLabelOn : c.whiteLabelOff}</p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#0d0d14] px-3 py-2">
          <p className="text-[10px] uppercase tracking-wide text-zinc-500">{c.summaryInstallStatus}</p>
          <p className="text-sm text-white mt-1">{metadata?.id ? c.installEmbedReady : c.installNotReady}</p>
        </div>
      </div>

      <div className="sticky top-4 z-10 rounded-xl border border-white/10 bg-[#0d0d14]/95 backdrop-blur px-4 py-3 flex items-center justify-between">
        <div className="text-xs text-zinc-400">
          {hasChanges ? c.stickyUnsaved : c.stickySaved}
        </div>
        <Button
          onClick={handleSave}
          disabled={isSaving || !hasChanges}
          className="h-9 bg-[#7a5bf8] hover:bg-[#6d4eeb] text-white"
        >
          {isSaving ? c.saving : hasChanges ? c.saveChanges : c.savedButton}
        </Button>
      </div>

      <div className="space-y-6">
        <div className="rounded-2xl border border-white/10 bg-[#0d0d14] p-5 md:p-6 space-y-4">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-[#7a5bf8]">1</span>
            <h3 className="text-sm font-medium text-white">{c.basicsTitle}</h3>
          </div>
          <p className="text-xs text-zinc-400">
            {c.basicsDescription}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2 md:col-span-2">
              <label className="text-xs text-zinc-400">{c.welcomeMessage}</label>
              <textarea
                value={welcomeMessage}
                onChange={(e) => setWelcomeMessage(e.target.value)}
                className="w-full min-h-24 rounded-xl border border-white/10 bg-[#08080f] px-3 py-2.5 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7a5bf8]"
                placeholder={c.welcomePlaceholder}
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs text-zinc-400">{c.widgetLanguage}</label>
              <select
                value={widgetLanguage}
                onChange={(e) => setWidgetLanguage(toWidgetLang(e.target.value))}
                className="w-full rounded-xl border border-white/10 bg-[#08080f] px-3 py-2.5 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7a5bf8]"
                disabled={!metadata}
              >
                <option value="fi">{c.langFinnish}</option>
                <option value="en">{c.langEnglish}</option>
                <option value="fr">{c.langFrench}</option>
                <option value="sv">{c.langSwedish}</option>
                <option value="de">{c.langGerman}</option>
                <option value="es">{c.langSpanish}</option>
                <option value="pt">{c.langPortuguese}</option>
              </select>
              <div className="flex items-center justify-between gap-2 text-xs">
                {languageSaveStatus === "success" ? (
                  <span className="inline-flex items-center gap-1 text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5" /> {d.common.saved}
                  </span>
                ) : (
                  <span className="text-zinc-500">{c.widgetLanguageHint}</span>
                )}
                <Button
                  onClick={handleSaveWidgetLanguage}
                  disabled={!metadata?.id || isSavingLanguage}
                  variant="outline"
                  className="h-8 border-white/15 bg-transparent text-zinc-200 hover:bg-white/5"
                >
                  {isSavingLanguage
                    ? c.saving
                    : languageSaveStatus === "error"
                    ? d.common.retry
                    : c.saveLanguage}
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <label className="text-xs text-zinc-400">{c.avatar}</label>
              <div
                className={`rounded-xl border bg-[#08080f] px-3 py-2.5 transition-colors ${
                  avatarDrop.isDragActive ? "border-[#7a5bf8]/70 bg-[#131021]" : "border-white/10"
                }`}
                {...avatarDrop.dropzoneProps}
              >
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-full overflow-hidden border border-white/10 bg-[#050509] flex items-center justify-center">
                    {botAvatarUrl ? (
                      <img src={botAvatarUrl} alt={c.avatarPreviewAlt} className="h-full w-full object-cover" />
                    ) : (
                      <Bot className="w-4 h-4 text-zinc-400" />
                    )}
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    <div>{c.avatarFormats}</div>
                    <div>{c.avatarMaxSize}</div>
                  </div>
                </div>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/jpg,image/webp"
                  onChange={handleAvatarFileSelect}
                  className="hidden"
                />
                <div className="mt-3 flex gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={isUploadingAvatar}
                    className="h-8 flex-1"
                  >
                    <Upload className="w-3.5 h-3.5 mr-1.5" />
                    {c.upload}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={handleRemoveAvatar}
                    disabled={!botAvatarUrl || isRemovingAvatar}
                    className="h-8 border border-white/10"
                  >
                    <Trash2 className="w-3.5 h-3.5 mr-1.5" />
                    {c.remove}
                  </Button>
                </div>
                {avatarDrop.isDragActive ? (
                  <p className="mt-2 text-[11px] text-[#b8a9ff]">{c.releaseDropAvatar}</p>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0d0d14] p-5 md:p-6 space-y-4">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-[#7a5bf8]">2</span>
            <Settings2 className="h-4 w-4 text-[#7a5bf8]" />
            <h3 className="text-sm font-medium text-white">{c.brandingTitle}</h3>
          </div>
          <p className="text-xs text-zinc-400">
            {c.brandingDescription}
          </p>
          <div className="space-y-2">
            <label className="text-xs text-zinc-400">{c.primaryColor}</label>
            <div className="flex items-center gap-2 flex-wrap">
              {BRAND_PRESET_COLORS.map(
                (color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => {
                      setPrimaryColor(color);
                      setCustomColorInput(color);
                    }}
                    className={`h-6 w-6 rounded-full border ${
                      normalizedPrimaryColor === color
                        ? "ring-2 ring-[#7a5bf8] ring-offset-2 ring-offset-[#0d0d14]"
                        : "border-white/20"
                    }`}
                    style={{ backgroundColor: color }}
                  />
                )
              )}
            </div>
          </div>
          <div
            className={`rounded-xl border bg-[#08080f] p-3 space-y-2 ${
              isCustomColorActive ? "border-[#7a5bf8]/70" : "border-white/10"
            }`}
          >
            <div>
              <p className="text-xs text-white">{c.customColor}</p>
              <p className="text-[11px] text-zinc-400">{c.customColorHint}</p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-[40px_1fr_auto] gap-2 items-center">
              <div
                className="h-10 w-10 rounded-md border border-white/15"
                style={{ backgroundColor: customHexValid ? normalizedCustomColorInput : normalizedPrimaryColor }}
                aria-label={c.customColorPreviewAria}
              />
              <input
                type="text"
                value={customColorInput}
                onChange={(e) => {
                  const nextRaw = e.target.value.toUpperCase();
                  setCustomColorInput(nextRaw);
                  const nextNormalized = normalizeHexColor(nextRaw);
                  if (isValidHexColor(nextNormalized)) {
                    setPrimaryColor(nextNormalized);
                  }
                }}
                className={`w-full rounded-xl border bg-[#050509] px-3 py-2 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7a5bf8] ${
                  showCustomHexError ? "border-red-500/60" : "border-white/10"
                }`}
                placeholder="#7A5BF8"
              />
              <label className="inline-flex items-center justify-center h-10 px-3 rounded-lg border border-white/15 bg-[#050509] text-xs text-zinc-200 cursor-pointer hover:bg-white/5">
                {c.pickColor}
                <input
                  type="color"
                  value={customHexValid ? normalizedCustomColorInput : normalizedPrimaryColor}
                  onChange={(e) => {
                    const nextColor = normalizeHexColor(e.target.value);
                    setCustomColorInput(nextColor);
                    setPrimaryColor(nextColor);
                  }}
                  className="sr-only"
                />
              </label>
            </div>
            {showCustomHexError ? (
              <p className="text-[11px] text-red-400">{c.hexInvalid}</p>
            ) : null}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="flex items-center justify-between rounded-xl border border-white/10 bg-[#08080f] px-3 py-2.5 text-sm text-zinc-300">
              <span>{c.showPoweredBy}</span>
              <input
                type="checkbox"
                checked={brandingEnabled}
                onChange={(e) => setBrandingEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-[#050509]"
                style={{ accentColor: "#7a5bf8" }}
              />
            </label>
            <label className="flex items-center justify-between rounded-xl border border-white/10 bg-[#08080f] px-3 py-2.5 text-sm text-zinc-300">
              <span>{c.openLinkNewTab}</span>
              <input
                type="checkbox"
                checked={brandingOpenInNewTab}
                onChange={(e) => setBrandingOpenInNewTab(e.target.checked)}
                disabled={!brandingEnabled}
                className="h-4 w-4 rounded border-white/20 bg-[#050509]"
                style={{ accentColor: "#7a5bf8" }}
              />
            </label>
            <div className="space-y-2">
              <label className="text-xs text-zinc-400">{c.poweredByText}</label>
              <input
                type="text"
                value={brandingText}
                onChange={(e) => setBrandingText(e.target.value)}
                maxLength={120}
                disabled={!brandingEnabled}
                className="w-full rounded-xl border border-white/10 bg-[#08080f] px-3 py-2 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7a5bf8]"
                placeholder={c.placeholderPoweredBy}
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs text-zinc-400">{c.poweredByUrl}</label>
              <input
                type="url"
                value={brandingUrl}
                onChange={(e) => setBrandingUrl(e.target.value)}
                disabled={!brandingEnabled}
                className="w-full rounded-xl border border-white/10 bg-[#08080f] px-3 py-2 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7a5bf8]"
                placeholder="https://zedchat.net"
              />
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0d0d14] p-5 md:p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-[#7a5bf8]">3</span>
                <h3 className="text-sm font-medium text-white">{c.salesOutcomeTitle}</h3>
              </div>
              <p className="text-xs text-zinc-400 mt-1">
                {c.salesOutcomeDescription}
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-zinc-300">
              <span>{c.enabledLabel}</span>
              <input
                type="checkbox"
                checked={salesOutcomeEnabled}
                onChange={(e) => setSalesOutcomeEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-white/20 bg-[#050509]"
                style={{ accentColor: "#7a5bf8" }}
              />
            </label>
          </div>
          <div className="space-y-2">
            <label className="text-xs text-zinc-400">{c.outcomeModeLabel}</label>
            <select
              value={salesOutcomeMode}
              onChange={(e) =>
                setSalesOutcomeMode(
                  (["none", "lead", "booking"].includes(e.target.value)
                    ? e.target.value
                    : "none") as "none" | "lead" | "booking"
                )
              }
              className="w-full rounded-xl border border-white/10 bg-[#08080f] px-3 py-2.5 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7a5bf8]"
            >
              <option value="none">{c.none}</option>
              <option value="lead">{c.modeLead}</option>
              <option value="booking">{c.modeBooking}</option>
            </select>
          </div>
          {!salesOutcomeEnabled || salesOutcomeMode === "none" ? (
            <p className="text-[11px] text-zinc-500 leading-relaxed rounded-md border border-white/10 bg-white/[0.03] px-3 py-2">
              {c.outcomeHintNone}
            </p>
          ) : null}

          {outcomeDetailVisible && isLeadMode ? (
            <>
              {leadDeliveryInfo ? (
                <div className="rounded-md border border-white/10 bg-[#050509]/80 px-3 py-2.5 space-y-1.5">
                  <p className="text-[10px] font-medium uppercase tracking-wide text-zinc-500">
                    {c.deliveryMethod}
                  </p>
                  <p
                    className={`text-[11px] font-medium ${
                      leadDeliveryInfo.delivery_method === "none"
                        ? "text-amber-300"
                        : "text-emerald-400"
                    }`}
                  >
                    {leadDeliveryInfo.delivery_method === "none"
                      ? c.deliveryNotConfigured
                      : c.deliveryReady}
                  </p>
                  <p className="text-xs text-zinc-100">{leadDeliveryInfo.summary}</p>
                  <p className="text-[11px] text-zinc-500 leading-snug">
                    {leadDeliveryInfo.detail}
                  </p>
                  <Link
                    href="/dashboard/global-settings"
                    className="inline-block text-[11px] text-[#7a5bf8] hover:text-[#8c72f9] underline"
                  >
                    {c.openSmtpSettings}
                  </Link>
                </div>
              ) : leadDeliveryLoading ? (
                <div className="h-16 animate-pulse rounded-md border border-white/5 bg-white/[0.03]" />
              ) : null}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-xs text-zinc-400">{c.leadDestEmail}</label>
                  <p className="text-[11px] text-zinc-500 leading-snug">
                    {c.leadDestHint}
                  </p>
                  <input
                    type="email"
                    value={leadDestinationEmail}
                    onChange={(e) => setLeadDestinationEmail(e.target.value)}
                    className={`w-full rounded-md border bg-[#050509] px-3 py-2 text-sm text-white ${
                      leadDestInvalid ? "border-red-500/50" : "border-white/10"
                    }`}
                    placeholder="leads@company.com"
                    autoComplete="email"
                  />
                  {leadDestEmpty ? (
                    <p className="text-[11px] text-amber-200/90">
                      {c.leadDestRequired}
                    </p>
                  ) : null}
                  {leadDestInvalid ? (
                    <p className="text-[11px] text-red-400">{c.invalidEmail}</p>
                  ) : null}
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-zinc-400">{c.leadMagnet}</label>
                  <p className="text-[11px] text-zinc-500 leading-snug">
                    {c.leadMagnetHint}
                  </p>
                  <input
                    type="text"
                    value={leadMagnet}
                    onChange={(e) => setLeadMagnet(e.target.value)}
                    className="w-full rounded-md border border-white/10 bg-[#050509] px-3 py-2 text-sm text-white"
                    placeholder="Free roadmap session"
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-zinc-400">{c.targetAudience}</label>
                  <input
                    type="text"
                    value={targetAudience}
                    onChange={(e) => setTargetAudience(e.target.value)}
                    className="w-full rounded-md border border-white/10 bg-[#050509] px-3 py-2 text-sm text-white"
                    placeholder={c.audiencePlaceholder}
                  />
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-zinc-400">{c.mainOutcome}</label>
                  <input
                    type="text"
                    value={mainOutcome}
                    onChange={(e) => setMainOutcome(e.target.value)}
                    className="w-full rounded-md border border-white/10 bg-[#050509] px-3 py-2 text-sm text-white"
                    placeholder={c.outcomePlaceholder}
                  />
                </div>
              </div>
              <div className="rounded-md border border-white/10 bg-[#050509]/60 px-3 py-3 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-white">{c.leadQuestionsTitle}</p>
                    <p className="text-[11px] text-zinc-500 mt-0.5 leading-snug">
                      {c.leadQuestionsHint}
                    </p>
                  </div>
                  <label className="flex items-center gap-2 shrink-0 cursor-pointer">
                    <span className="text-[11px] text-zinc-400">{c.enable}</span>
                    <input
                      type="checkbox"
                      checked={leadQuestionsEnabled}
                      onChange={(e) => setLeadQuestionsEnabled(e.target.checked)}
                      className="h-4 w-4 rounded border-white/20 bg-[#050509]"
                      style={{ accentColor: "#7a5bf8" }}
                    />
                  </label>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-2">
                    <label className="text-xs text-zinc-400">{c.leadQuestion1}</label>
                    <input
                      type="text"
                      value={leadQuestion1}
                      onChange={(e) => setLeadQuestion1(e.target.value)}
                      disabled={!leadQuestionsEnabled}
                      className="w-full rounded-md border border-white/10 bg-[#050509] px-3 py-2 text-sm text-white disabled:opacity-50"
                      placeholder={d.common.optional}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs text-zinc-400">{c.leadQuestion2}</label>
                    <input
                      type="text"
                      value={leadQuestion2}
                      onChange={(e) => setLeadQuestion2(e.target.value)}
                      disabled={!leadQuestionsEnabled}
                      className="w-full rounded-md border border-white/10 bg-[#050509] px-3 py-2 text-sm text-white disabled:opacity-50"
                      placeholder={d.common.optional}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs text-zinc-400">{c.leadQuestion3}</label>
                    <input
                      type="text"
                      value={leadQuestion3}
                      onChange={(e) => setLeadQuestion3(e.target.value)}
                      disabled={!leadQuestionsEnabled}
                      className="w-full rounded-md border border-white/10 bg-[#050509] px-3 py-2 text-sm text-white disabled:opacity-50"
                      placeholder={d.common.optional}
                    />
                  </div>
                </div>
              </div>
            </>
          ) : null}

          {outcomeDetailVisible && isBookingMode ? (
            <>
              <p className="text-[11px] text-zinc-500 leading-relaxed">
                {c.bookingHint}
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="text-xs text-zinc-400">{c.bookingUrl}</label>
                  <p className="text-[11px] text-zinc-500 leading-snug">
                    {c.bookingUrlHint}
                  </p>
                  <input
                    type="url"
                    value={ctaUrl}
                    onChange={(e) => setCtaUrl(e.target.value)}
                    className={`w-full rounded-md border bg-[#050509] px-3 py-2 text-sm text-white ${
                      bookingUrlInvalid ? "border-amber-500/50" : "border-white/10"
                    }`}
                    placeholder="https://..."
                    autoComplete="url"
                  />
                  {!bookingUrlTrimmed ? (
                    <p className="text-[11px] text-amber-200/90">
                      {c.bookingUrlMissing}
                    </p>
                  ) : null}
                  {bookingUrlInvalid ? (
                    <p className="text-[11px] text-amber-200/90">
                      {c.bookingUrlInvalid}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-2">
                  <label className="text-xs text-zinc-400">{c.bookingCtaLabel}</label>
                  <input
                    type="text"
                    value={ctaLabel}
                    onChange={(e) => setCtaLabel(e.target.value)}
                    onBlur={(e) => {
                      const v = e.target.value.trim();
                      if (salesOutcomeEnabled && salesOutcomeMode === "booking" && !v) {
                        setCtaLabel(OUTCOME_CTA_DEFAULTS.booking);
                      }
                    }}
                    className="w-full rounded-md border border-white/10 bg-[#050509] px-3 py-2 text-sm text-white"
                    placeholder={OUTCOME_CTA_DEFAULTS.booking}
                  />
                </div>
              </div>
              <div className="border border-white/10 rounded-md overflow-hidden">
                <button
                  type="button"
                  onClick={() => setProductBookingAdvancedOpen((o) => !o)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs text-zinc-300 bg-white/[0.03] hover:bg-white/[0.06]"
                >
                  <span>{c.advancedSettings}</span>
                  <ChevronDown
                    className={`h-4 w-4 text-zinc-500 transition-transform shrink-0 ${
                      productBookingAdvancedOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>
                {productBookingAdvancedOpen ? (
                  <div className="px-3 pb-3 pt-1 space-y-3 border-t border-white/10 bg-[#050509]/50">
                    <div className="space-y-2">
                      <label className="text-xs text-zinc-400">{c.targetAudience}</label>
                      <input
                        type="text"
                        value={targetAudience}
                        onChange={(e) => setTargetAudience(e.target.value)}
                        className="w-full rounded-md border border-white/10 bg-[#050509] px-3 py-2 text-sm text-white"
                        placeholder={c.audiencePlaceholder}
                      />
                    </div>
                    <div className="space-y-2">
                      <label className="text-xs text-zinc-400">{c.mainOutcome}</label>
                      <input
                        type="text"
                        value={mainOutcome}
                        onChange={(e) => setMainOutcome(e.target.value)}
                        className="w-full rounded-md border border-white/10 bg-[#050509] px-3 py-2 text-sm text-white"
                        placeholder={c.outcomePlaceholder}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            </>
          ) : null}
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0d0d14] p-5 md:p-6">
          <div className="mb-4">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold text-[#7a5bf8]">4</span>
              <h3 className="text-sm font-medium text-white">{c.installationTitle}</h3>
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              {c.installationDescription}
            </p>
          </div>
          <EmbedCodeConfig chatbotId={metadata?.id} widgetLanguage={widgetLanguage} />
        </div>
      </div>
    </div>
  );

  return !canUsePro ? (
    <PremiumFeatureOverlay
      debugContext={{
        source: "dashboard/chatbot",
        billingFromParent: billingState,
        canUseProFromParent: canUsePro,
      }}
    >
      {content}
    </PremiumFeatureOverlay>
  ) : (
    content
  );
};

export default ChatbotPage;
