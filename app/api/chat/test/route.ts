import { db } from "@/db/client";
import { knowledge_source } from "@/db/schema";
import { countConversationTokens } from "@/lib/countConversationTokens";
import { isAuthorized } from "@/lib/isAuthorized";
import { openai, summarizeConversation } from "@/lib/openAI";
import { buildTestChatSystemPrompt } from "@/lib/widget-chat-prompt";
import { inArray } from "drizzle-orm";
import { NextResponse } from "next/server";

function detectReplyLanguage(text: string): "fi" | "en" {
  const input = String(text || "").toLowerCase();
  if (
    /[äöå]/.test(input) ||
    /\b(ja|on|mitä|mikä|kuinka|hinta|paljon|voiko|haluan|kiitos|moi|hei)\b/.test(input)
  ) {
    return "fi";
  }
  return "en";
}

function tokenizeForRelevance(text: string): string[] {
  const stopwords = new Set([
    "this",
    "that",
    "with",
    "from",
    "about",
    "what",
    "where",
    "when",
    "your",
    "have",
    "will",
    "would",
    "could",
    "should",
    "does",
    "how",
    "much",
    "into",
    "for",
    "the",
    "and",
    "are",
    "can",
    "you",
    "että",
    "mitä",
    "mikä",
    "kuinka",
    "paljon",
    "tämä",
    "tuo",
    "se",
    "kun",
    "jos",
    "joka",
    "voi",
    "voida",
    "te",
    "sinä",
  ]);
  return String(text || "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 4 && !stopwords.has(token));
}

function scoreSourceAgainstQuery(query: string, content: string): number {
  const tokens = tokenizeForRelevance(query);
  if (!tokens.length) return 0;
  const body = String(content || "").toLowerCase();
  let score = 0;
  for (const token of tokens) {
    if (body.includes(token)) score += 1;
  }
  return score;
}

function fallbackMessageFor(text: string): string {
  const fi = [
    "En osaa sanoa tuota varmasti.",
    "Hyvä kysymys - en osaa sanoa sitä varmasti.",
    "En halua arvata väärin.",
    "En ole tuosta ihan varma.",
  ];
  const en = [
    "I cannot say that for sure.",
    "Good question - I cannot say that with confidence.",
    "I do not want to guess wrong.",
    "I am not fully sure about that.",
  ];
  const lang = detectReplyLanguage(text);
  const pool = lang === "fi" ? fi : en;
  const idx = Math.abs(String(text || "").length) % pool.length;
  return pool[idx];
}

export async function POST(req: Request) {
  const user = await isAuthorized();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let { messages, knowledge_source_ids } = await req.json();
  const lastMessage = messages[messages.length - 1];
  const lastUserText = String(lastMessage?.content || "");

  let context = "";
  let retrievalSources: { id: string; content: string | null }[] = [];
  let groundedSources: { id: string; content: string | null; score: number }[] = [];
  let usedGroundingFallback = false;
  let fallbackReason = "";

  if (knowledge_source_ids && knowledge_source_ids.length > 0) {
    const sources = await db
      .select({
        id: knowledge_source.id,
        content: knowledge_source.content,
      })
      .from(knowledge_source)
      .where(inArray(knowledge_source.id, knowledge_source_ids));

    retrievalSources = sources;
    groundedSources = sources
      .map((source) => ({
        id: source.id,
        content: source.content,
        score: scoreSourceAgainstQuery(lastUserText, source.content || ""),
      }))
      .filter((source) => source.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 6);

    context = groundedSources
      .map((s) => s.content)
      .filter(Boolean)
      .join("\n\n");
  }

  if (!knowledge_source_ids?.length) {
    usedGroundingFallback = true;
    fallbackReason = "no_requested_sources";
  } else if (!retrievalSources.length) {
    usedGroundingFallback = true;
    fallbackReason = "no_sources_found";
  } else if (!groundedSources.length) {
    usedGroundingFallback = true;
    fallbackReason = "no_relevant_sources";
  }

  const tokenCount = countConversationTokens(messages);

  if (tokenCount > 6000) {
    const recentMessages = messages.slice(-10);

    const olderMessages = messages.slice(0, -10);

    if (olderMessages.length > 0) {
      const summary = await summarizeConversation(olderMessages);

      context = `PREVIOUS CONVERSATION SUMMARY:\n${summary} \n\n` + context;
      messages = recentMessages;
    }
  }

  const systemPrompt = buildTestChatSystemPrompt(context || "");

  if (usedGroundingFallback) {
    const fallbackReply = fallbackMessageFor(lastUserText);
    if (process.env.NODE_ENV !== "production") {
      console.info("[TEST CHAT GROUNDING DECISION]", {
        requested_knowledge_source_ids: knowledge_source_ids || [],
        retrieved_source_ids: retrievalSources.map((source) => source.id),
        relevant_source_ids: groundedSources.map((source) => source.id),
        grounded_to_knowledge_base: false,
        used_fallback: true,
        fallback_reason: fallbackReason,
      });
    }
    return NextResponse.json({ response: fallbackReply });
  }

  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [{ role: "system", content: systemPrompt }, ...messages],
      temperature: 0.7,
      max_tokens: 200,
    });

    const reply =
      completion.choices[0].message.content ||
      "I'm sorry, I couldn't generate a response.";

    if (process.env.NODE_ENV !== "production") {
      console.info("[TEST CHAT GROUNDING DECISION]", {
        requested_knowledge_source_ids: knowledge_source_ids || [],
        retrieved_source_ids: retrievalSources.map((source) => source.id),
        relevant_source_ids: groundedSources.map((source) => source.id),
        grounded_to_knowledge_base: true,
        used_fallback: false,
      });
    }

    return NextResponse.json({ response: reply });
  } catch (error) {
    console.error("OpenAI Error:", error);
    return NextResponse.json(
      { response: "An error occurred while processing your request." },
      { status: 500 }
    );
  }
}
