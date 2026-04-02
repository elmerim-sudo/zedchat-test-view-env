import { db } from "@/db/client";
import { chatBotMetadata } from "@/db/schema";
import {
  normalizeLeadFollowupMethod,
  type LeadFollowupMethod,
} from "@/lib/lead-completion-reply";
import {
  normalizeLeadQuestionsPayload,
  type LeadQuestion,
} from "@/lib/lead-questions";
import { eq, sql } from "drizzle-orm";

export type SalesOutcomeMode = "none" | "lead" | "product" | "booking";

export type LoadedChatbotSalesConfig = {
  enabled: boolean;
  mode: SalesOutcomeMode;
  leadDestinationEmail?: string;
  leadMagnet?: string;
  leadFollowupMethod: LeadFollowupMethod;
  leadFollowupCopy?: string;
  targetAudience?: string;
  mainOutcome?: string;
  topBenefits?: string[];
  callToActionLabel?: string;
  callToActionSecondaryLabel?: string;
  callToActionUrl?: string;
  leadQuestionsEnabled?: boolean;
  leadQuestions?: LeadQuestion[];
};

type SalesConfigMetadataRow = {
  sales_outcome_enabled?: boolean | null;
  sales_outcome_mode?: string | null;
  sales_profile_json?: string | null;
};

function normalizeMode(value: unknown): SalesOutcomeMode {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "lead" || raw === "product" || raw === "booking") return raw;
  return "none";
}

export function mergeSalesProfilePatch(
  existingJson: string | null | undefined,
  patch: Record<string, string>
): string | null {
  const base = parseSalesProfile(existingJson);
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    const trimmed = String(value ?? "").trim();
    if (!trimmed) {
      delete merged[key];
    } else {
      merged[key] = trimmed;
    }
  }
  if (Object.keys(merged).length === 0) return null;
  return JSON.stringify(merged);
}

export function parseSalesProfile(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === "object") return value as Record<string, unknown>;
  if (typeof value !== "string") return {};

  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function cleanString(value: unknown): string | undefined {
  const str = String(value ?? "").trim();
  return str.length > 0 ? str : undefined;
}

function toLoadedConfig(row: SalesConfigMetadataRow | null): LoadedChatbotSalesConfig {
  const profile = parseSalesProfile(row?.sales_profile_json);
  const topBenefitsRaw = Array.isArray(profile.topBenefits)
    ? profile.topBenefits
    : Array.isArray(profile.top_benefits)
    ? profile.top_benefits
    : [];
  const topBenefits = topBenefitsRaw
    .map((item) => cleanString(item))
    .filter((item): item is string => Boolean(item))
    .slice(0, 8);

  const followRaw =
    profile.leadFollowupMethod ??
    profile.lead_followup_method ??
    profile.lead_followup ??
    "";

  return {
    enabled: Boolean(row?.sales_outcome_enabled),
    mode: normalizeMode(row?.sales_outcome_mode),
    leadDestinationEmail: cleanString(
      profile.leadDestinationEmail ?? profile.lead_destination_email
    ),
    leadMagnet: cleanString(profile.leadMagnet ?? profile.lead_magnet),
    leadFollowupMethod: normalizeLeadFollowupMethod(followRaw),
    leadFollowupCopy: cleanString(
      profile.leadFollowupCopy ?? profile.lead_followup_copy
    ),
    targetAudience: cleanString(profile.targetAudience ?? profile.target_audience),
    mainOutcome: cleanString(profile.mainOutcome ?? profile.main_outcome),
    topBenefits: topBenefits.length ? topBenefits : undefined,
    callToActionLabel: cleanString(
      profile.callToActionLabel ?? profile.call_to_action_label ?? profile.ctaLabel
    ),
    callToActionSecondaryLabel: cleanString(
      profile.callToActionSecondaryLabel ??
        profile.call_to_action_secondary_label ??
        profile.secondaryCtaLabel ??
        profile.secondary_cta_label
    ),
    callToActionUrl: cleanString(
      profile.callToActionUrl ?? profile.call_to_action_url ?? profile.ctaUrl
    ),
    leadQuestionsEnabled: Boolean(
      profile.leadQuestionsEnabled ?? profile.lead_questions_enabled
    ),
    leadQuestions: normalizeLeadQuestionsPayload(
      profile.leadQuestions ?? profile.lead_questions
    ),
  };
}

export async function ensureSalesOutcomeColumns() {
  await db.execute(sql`
    ALTER TABLE "chatBotMetadata"
    ADD COLUMN IF NOT EXISTS "sales_outcome_enabled" boolean DEFAULT false NOT NULL;
  `);
  await db.execute(sql`
    ALTER TABLE "chatBotMetadata"
    ADD COLUMN IF NOT EXISTS "sales_outcome_mode" text DEFAULT 'none' NOT NULL;
  `);
  await db.execute(sql`
    ALTER TABLE "chatBotMetadata"
    ADD COLUMN IF NOT EXISTS "sales_profile_json" text;
  `);
}

export async function loadChatbotSalesConfig(params: {
  chatbotId?: string;
  preloadedMetadata?: SalesConfigMetadataRow | null;
}): Promise<LoadedChatbotSalesConfig> {
  await ensureSalesOutcomeColumns();

  if (params.preloadedMetadata) {
    return toLoadedConfig(params.preloadedMetadata);
  }

  if (!params.chatbotId) {
    return {
      enabled: false,
      mode: "none",
      leadFollowupMethod: "manual_email",
    };
  }

  const [row] = await db
    .select({
      sales_outcome_enabled: chatBotMetadata.sales_outcome_enabled,
      sales_outcome_mode: chatBotMetadata.sales_outcome_mode,
      sales_profile_json: chatBotMetadata.sales_profile_json,
    })
    .from(chatBotMetadata)
    .where(eq(chatBotMetadata.id, params.chatbotId))
    .limit(1);

  return toLoadedConfig(row || null);
}
