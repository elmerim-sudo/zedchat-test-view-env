import OpenAI from "openai";
import https from "https";
import { assertCriticalServerEnv } from "@/lib/security/critical-env";

assertCriticalServerEnv();

const agent = new https.Agent({
  // Keep strict TLS verification in production.
  rejectUnauthorized: process.env.NODE_ENV === "production",
});

const customFetch = (url: RequestInfo | URL, init?: RequestInit) => {
  return fetch(url, {
    ...init,
    // @ts-ignore - Node.js specific
    agent: url.toString().startsWith("https") ? agent : undefined,
  });
};

export const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
  fetch: customFetch,
  baseURL: process.env.OPENAI_BASE_URL,
});

const KNOWLEDGE_SUMMARY_SYSTEM = `You summarize source text for internal storage.
Output in the same language as the input. Be factual and concise. Do not add sales tone or claims not in the source.`;

export async function summarizeMarkdown(markdown: string) {
  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.1,
      max_tokens: 900,
      messages: [
        {
          role: "system",
          content: KNOWLEDGE_SUMMARY_SYSTEM,
        },
        {
          role: "user",
          content: markdown,
        },
      ],
    });

    return completion.choices[0].message.content?.trim() ?? "";
  } catch (error) {
    console.error("Error in summarizeMarkdown:", error);
    throw error;
  }
}

const CONVERSATION_SUMMARY_SYSTEM = `You compress a chat transcript into a short factual summary for internal context.
Preserve language (Finnish stays Finnish). No persona, no sales pitch. Focus on decisions, questions asked, and facts stated.`;

export async function summarizeConversation(messages: any[]) {
  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.3,
      max_tokens: 500,
      messages: [
        {
          role: "system",
          content: CONVERSATION_SUMMARY_SYSTEM,
        },
        ...messages,
      ],
    });

    return completion.choices[0].message.content?.trim() ?? "";
  } catch (error) {
    console.error("Error in summarizeConversation:", error);
    throw error;
  }
}
