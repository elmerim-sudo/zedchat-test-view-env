import { sql } from "drizzle-orm";
import { boolean, integer, pgTable, text } from "drizzle-orm/pg-core";

export const user = pgTable("user", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),

  organization_id: text("organization_id").notNull(),
  name: text("name"),
  email: text("email").notNull().unique(),
  image: text("image"),

  created_at: text("created_at").default(sql`now()`),

  // 🔥 LISÄÄ NÄMÄ
  stripe_customer_id: text("stripe_customer_id"),
  stripe_subscription_id: text("stripe_subscription_id"),
  plan: text("plan").default("free"), // free | pro
  subscription_status: text("subscription_status"),
  trial_end: text("trial_end"),
  current_period_end: text("current_period_end"),
  cancel_at_period_end: boolean("cancel_at_period_end").default(false),

  /** Dashboard UI language: "fi" | "en" (nullable = use cookie / browser fallback) */
  dashboard_locale: text("dashboard_locale"),
});


export const metadata = pgTable("metadata", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  user_email: text("user_email").notNull(),
  organization_id: text("organization_id"),
  business_name: text("business_name").notNull(),
  website_url: text("website_url").notNull(),
  external_links: text("external_links"),
  created_at: text("created_at").default(sql`now()`),
});

export const knowledge_source = pgTable("knowledge_source", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  user_email: text("user_email").notNull(),
  organization_id: text("organization_id"),
  type: text("type").notNull(),
  name: text("name").notNull(),
  status: text("status").notNull().default("active"),
  source_url: text("source_url"),
  content: text("content"),
  meta_data: text("meta_data"),
  last_updated: text("last_updated").default(sql`now()`),
  created_at: text("created_at").default(sql`now()`),
});

export const sections = pgTable("sections", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  user_email: text("user_email").notNull(),
  organization_id: text("organization_id"),
  name: text("name").notNull(),
  description: text("description").notNull(),
  source_ids: text("source_ids").array().notNull(),
  tone: text("tone").notNull(),
  allowed_topics: text("allowed_topics"),
  blocked_topics: text("blocked_topics"),
  status: text("status").notNull().default("active"),
  created_at: text("created_at").default(sql`now()`),
});

export const chatBotMetadata = pgTable("chatBotMetadata", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  user_email: text("user_email").notNull(),
  organization_id: text("organization_id"),
  color: text("color").default("#4f39f6"),
  welcome_message: text("welcome_message").default(
    "Hei, miten voin auttaa sinua tänään?"
  ),
  branding_enabled: boolean("branding_enabled").notNull().default(true),
  branding_text: text("branding_text")
    .notNull()
    .default("Powered by ZedChat"),
  branding_url: text("branding_url")
    .notNull()
    .default("https://zedchat.net"),
  branding_open_in_new_tab: boolean("branding_open_in_new_tab")
    .notNull()
    .default(true),
  bot_avatar_url: text("bot_avatar_url"),
  bot_avatar_path: text("bot_avatar_path"),
  sales_outcome_enabled: boolean("sales_outcome_enabled")
    .notNull()
    .default(false),
  sales_outcome_mode: text("sales_outcome_mode").notNull().default("none"),
  sales_profile_json: text("sales_profile_json"),
  created_at: text("created_at").default(sql`now()`),
});

export const teamMembers = pgTable("team_members", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  user_email: text("user_email").notNull(),
  name: text("name").notNull(),
  organization_id: text("organization_id").notNull(),
  role: text("role").notNull().default("member"),
  status: text("status").notNull().default("pending"),
  created_at: text("created_at").default(sql`now()`),
});

export const conversation = pgTable("conversation", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  visitor_ip: text("visitor_ip"),
  name: text("name"),
  organization_id: text("organization_id"),
  chatbot_id: text("chatbot_id").notNull(),
  sales_memory_json: text("sales_memory_json"),
  created_at: text("created_at").default(sql`now()`),
});

export const messages = pgTable("messages", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  conversation_id: text("conversation_id").notNull(),
  role: text("role").notNull(),
  content: text("content").notNull(),
  created_at: text("created_at").default(sql`now()`),
});

export const chatLeads = pgTable("chat_leads", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  organization_id: text("organization_id"),
  chatbot_id: text("chatbot_id").notNull(),
  conversation_id: text("conversation_id").notNull(),
  email: text("email").notNull(),
  name: text("name"),
  note: text("note"),
  status: text("status").notNull().default("new"),
  delivery_status: text("delivery_status").notNull().default("pending"),
  retry_count: integer("retry_count").notNull().default(0),
  max_retry_count: integer("max_retry_count").notNull().default(3),
  last_retry_at: text("last_retry_at"),
  next_retry_at: text("next_retry_at"),
  last_delivery_attempt_at: text("last_delivery_attempt_at"),
  delivered_at: text("delivered_at"),
  delivery_error: text("delivery_error"),
  /** JSON: { qId: { question, answer } } from configured lead questions */
  lead_answers_json: text("lead_answers_json"),
  /** JSON snapshot at capture (e.g. { leadMagnet }); not used for conversation dumps in email */
  lead_email_context_json: text("lead_email_context_json"),
  created_at: text("created_at").default(sql`now()`),
});

export const chatCtaEvents = pgTable("chat_cta_events", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  organization_id: text("organization_id").notNull(),
  chatbot_id: text("chatbot_id").notNull(),
  conversation_id: text("conversation_id").notNull(),
  cta_type: text("cta_type").notNull(),
  cta_variant: text("cta_variant"),
  cta_label: text("cta_label"),
  cta_url: text("cta_url"),
  recommended_option_name: text("recommended_option_name"),
  recommendation_reason: text("recommendation_reason"),
  source_mode: text("source_mode").notNull().default("none"),
  event_type: text("event_type").notNull(),
  created_at: text("created_at").default(sql`now()`),
});

export const chatLeadDeliveryEvents = pgTable("chat_lead_delivery_events", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  lead_id: text("lead_id").notNull(),
  organization_id: text("organization_id").notNull(),
  chatbot_id: text("chatbot_id").notNull(),
  event_type: text("event_type").notNull(),
  message: text("message"),
  error_code: text("error_code"),
  error_detail: text("error_detail"),
  created_at: text("created_at").default(sql`now()`),
});

export const leadRetryRuns = pgTable("lead_retry_runs", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  organization_id: text("organization_id"),
  trigger_type: text("trigger_type").notNull(),
  processed: integer("processed").notNull().default(0),
  succeeded: integer("succeeded").notNull().default(0),
  failed: integer("failed").notNull().default(0),
  skipped: integer("skipped").notNull().default(0),
  created_at: text("created_at").default(sql`now()`),
});

export const workspaceSmtpSettings = pgTable("workspace_smtp_settings", {
  organization_id: text("organization_id").primaryKey(),
  smtp_enabled: boolean("smtp_enabled").notNull().default(false),
  smtp_host: text("smtp_host"),
  smtp_port: text("smtp_port"),
  smtp_secure: boolean("smtp_secure").notNull().default(false),
  smtp_username: text("smtp_username"),
  smtp_password_encrypted: text("smtp_password_encrypted"),
  smtp_from_email: text("smtp_from_email"),
  smtp_from_name: text("smtp_from_name"),
  smtp_reply_to: text("smtp_reply_to"),
  smtp_use_custom_sender: boolean("smtp_use_custom_sender")
    .notNull()
    .default(false),
  updated_by_email: text("updated_by_email"),
  updated_at: text("updated_at").default(sql`now()`),
  created_at: text("created_at").default(sql`now()`),
});

export const accountSmtpSettings = pgTable("account_smtp_settings", {
  user_email: text("user_email").primaryKey(),
  smtp_enabled: boolean("smtp_enabled").notNull().default(false),
  smtp_host: text("smtp_host"),
  smtp_port: text("smtp_port"),
  smtp_secure: boolean("smtp_secure").notNull().default(false),
  smtp_username: text("smtp_username"),
  smtp_password_encrypted: text("smtp_password_encrypted"),
  smtp_from_email: text("smtp_from_email"),
  smtp_from_name: text("smtp_from_name"),
  smtp_reply_to: text("smtp_reply_to"),
  smtp_use_custom_sender: boolean("smtp_use_custom_sender")
    .notNull()
    .default(false),
  updated_by_email: text("updated_by_email"),
  updated_at: text("updated_at").default(sql`now()`),
  created_at: text("created_at").default(sql`now()`),
});

export const widgets = pgTable("widgets", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  organization_id: text("organization_id").notNull(),
  name: text("name").notNull(),
  allowed_domains: text("allowed_domains").array(),
  // Widget language for localized UI strings in the embed.
  // Keep it compatible with widget.js data-lang and /api/widget/config?lang=...
  language: text("language").default("fi"),
  status: text("status").notNull().default("active"),
  created_at: text("created_at").default(sql`now()`),
});

export const organizationBilling = pgTable("organization_billing", {
  organization_id: text("organization_id").primaryKey(),
  stripe_customer_id: text("stripe_customer_id"),
  stripe_subscription_id: text("stripe_subscription_id"),
  plan: text("plan").notNull().default("free"),
  subscription_status: text("subscription_status"),
  vat_status: text("vat_status"),
  vat_id: text("vat_id"),
  vat_tax_rate_id: text("vat_tax_rate_id"),
  trial_end: text("trial_end"),
  current_period_end: text("current_period_end"),
  cancel_at_period_end: boolean("cancel_at_period_end").default(false),
  activated_at: text("activated_at"),
  deactivated_at: text("deactivated_at"),
  created_at: text("created_at").default(sql`now()`),
});

export const organizationMessageUsage = pgTable("organization_message_usage", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  organization_id: text("organization_id").notNull(),
  period_start: text("period_start").notNull(),
  period_end: text("period_end").notNull(),
  user_message_count: integer("user_message_count").notNull().default(0),
  assistant_message_count: integer("assistant_message_count").notNull().default(0),
  total_message_count: integer("total_message_count").notNull().default(0),
  updated_at: text("updated_at").default(sql`now()`),
  created_at: text("created_at").default(sql`now()`),
});

export const workspaceDeletions = pgTable("workspace_deletions", {
  organization_id: text("organization_id").primaryKey(),
  deleted_at: text("deleted_at").notNull().default(sql`now()`),
  deleted_by_email: text("deleted_by_email").notNull(),
  reason: text("reason"),
});