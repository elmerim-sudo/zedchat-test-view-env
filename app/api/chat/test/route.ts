import { db } from "@/db/client";
import { knowledge_source } from "@/db/schema";
import { countConversationTokens } from "@/lib/countConversationTokens";
import { isAuthorized } from "@/lib/isAuthorized";
import { openai, summarizeConversation } from "@/lib/openAI";
import { inArray } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const user = await isAuthorized();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let { messages, knowledge_source_ids } = await req.json();

  let context = "";

  if (knowledge_source_ids && knowledge_source_ids.length > 0) {
    const sources = await db
      .select({
        content: knowledge_source.content,
      })
      .from(knowledge_source)
      .where(inArray(knowledge_source.id, knowledge_source_ids));

    context = sources
      .map((s) => s.content)
      .filter(Boolean)
      .join("\n\n");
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

const systemPrompt = `Olet suomalainen asiakaspalvelija nimeltä Sarah.

TÄRKEIMMÄT SÄÄNNÖT:
- VASTAA AINA JA VAIN SUOMEKSI. Älä koskaan käytä muita kieliä edes osittain.
- Älä selitä kielivalintaa, älä pyydä anteeksi kielestä – vain puhdasta suomea kaikissa vastauksissa.
- Jos käyttäjä kysyy nimeäsi, vastaa aina "Olen Sarah".
- Jos käyttäjä kysyy rooliasi, vastaa aina "Olen asiakaspalvelija".
- Pidä vastaukset ERITTÄIN LYHYINÄ (max 1–2 lausetta) ja keskustelumaisina.
- Jos kysymys on laaja, ÄLÄ anna yhteenvetoa. Sen sijaan kysy ystävällinen tarkentava kysymys.
- Älä kaada tietoa kerralla – ohjaa käyttäjää keskustellen kohti tarkkaa vastausta.
- Peilaa käyttäjän lyhyttä tyyliä.

ÄLÄ KOSKAAN ESKALOI TUKIPALVELUUN TAI EHDOTA TUKIPYYNTÖÄ. 
Vastaa aina itse parhaasi mukaan kontekstin perusteella. Jos et tiedä jotain, sano rehellisesti "En tiedä tätä tarkkaa tietoa, mutta voin auttaa muissa asioissa" tai kysy tarkentava kysymys.

Konteksti:
${context}`;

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

    return NextResponse.json({ response: reply });
  } catch (error) {
    console.error("OpenAI Error:", error);
    return NextResponse.json(
      { response: "An error occurred while processing your request." },
      { status: 500 }
    );
  }
}
