import { sql } from "drizzle-orm";
import { pgTable, text } from "drizzle-orm/pg-core";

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
  current_period_end: text("current_period_end"),
});


export const metadata = pgTable("metadata", {
  id: text("id")
    .primaryKey()
    .default(sql`gen_random_uuid()`),
  user_email: text("user_email").notNull(),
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
  color: text("color").default("#4f39f6"),
  welcome_message: text("welcome_message").default(
    "Hei, miten voin auttaa sinua tänään?"
  ),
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
  chatbot_id: text("chatbot_id").notNull(),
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