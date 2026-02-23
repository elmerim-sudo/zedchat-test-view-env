import { NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { db } from "@/db/client";
import {
  conversation,
  knowledge_source,
  messages as messagesTable,
  user,
  chatBotMetadata,
} from "@/db/schema";
import { eq, inArray } from "drizzle-orm";
import { countConversationTokens } from "@/lib/countConversationTokens";
import { openai, summarizeConversation } from "@/lib/openAI";

export async function POST(req: Request) {
  console.log("🔥 PUBLIC API HIT");

  const authHeader =
    req.headers.get("authorization") || req.headers.get("Authorization");

  const token = authHeader?.split(" ")[1];

  if (!token) {
    return NextResponse.json(
      { error: "Missing session token" },
      { status: 401 }
    );
  }

  let sessionId: string | undefined;
  let widgetId: string | undefined;

  try {
    const secret = new TextEncoder().encode(process.env.JWT_SECRET!);
    const { payload } = await jwtVerify(token, secret);

    sessionId = payload.sessionId as string;
    widgetId = payload.widgetId as string;

    if (!sessionId || !widgetId) {
      throw new Error("Invalid Token Payload");
    }
  } catch (error) {
    console.error("Token Verification Failed:", error);
    return NextResponse.json(
      { error: "Invalid or expired session token" },
      { status: 401 }
    );
  }

  /* =====================================================
     ✅ CHATBOT + PRO CHECK
  ====================================================== */

  try {
    const [chatbot] = await db
      .select()
      .from(chatBotMetadata)
      .where(eq(chatBotMetadata.id, widgetId!))
      .limit(1);

    if (!chatbot) {
      return NextResponse.json(
        { error: "Chatbot not found" },
        { status: 404 }
      );
    }

    const [owner] = await db
      .select()
      .from(user)
      .where(eq(user.email, chatbot.user_email))
      .limit(1);

    if (!owner) {
      return NextResponse.json(
        { error: "Owner not found" },
        { status: 404 }
      );
    }

    if (owner.plan !== "pro") {
      return NextResponse.json(
        { error: "Upgrade required" },
        { status: 403 }
      );
    }

    console.log("✅ PRO CHECK PASSED");
  } catch (error) {
    console.error("Pro validation error:", error);
    return NextResponse.json(
      { error: "Authorization error" },
      { status: 500 }
    );
  }

  /* =====================================================
     AI LOGIIKKA
  ====================================================== */

  let { messages, knowledge_source_ids } = await req.json();
  const lastMessage = messages[messages.length - 1];

  try {
    const [existingConv] = await db
      .select()
      .from(conversation)
      .where(eq(conversation.id, sessionId!))
      .limit(1);

    if (!existingConv) {
      const forwardedFor = req.headers.get("x-forwarded-for");
      const ip = forwardedFor ? forwardedFor.split(",")[0] : "Unknown IP";

      await db.insert(conversation).values({
        id: sessionId!,
        chatbot_id: widgetId!,
        visitor_ip: ip,
        name: `#Asiakas(${ip})`,
      });
    }

    if (lastMessage?.role === "user") {
      await db.insert(messagesTable).values({
        conversation_id: sessionId!,
        role: "user",
        content: lastMessage.content,
      });
    }
  } catch (error) {
    console.error("Database Persistence Error:", error);
  }

  let context = "";

  if (knowledge_source_ids?.length > 0) {
    try {
      const sources = await db
        .select({ content: knowledge_source.content })
        .from(knowledge_source)
        .where(inArray(knowledge_source.id, knowledge_source_ids));

      context = sources
        .map((s) => s.content)
        .filter(Boolean)
        .join("\n\n");
    } catch (err) {
      console.error("RAG Retrieval Error:", err);
    }
  }

  const tokenCount = countConversationTokens(messages);

  if (tokenCount > 6000) {
    const recentMessages = messages.slice(-10);
    const olderMessages = messages.slice(0, -10);

    if (olderMessages.length > 0) {
      const summary = await summarizeConversation(olderMessages);
      context =
        `PREVIOUS CONVERSATION SUMMARY:\n${summary}\n\n` + context;
      messages = recentMessages;
    }
  }

  /* =====================================================
     🔥 SAMA PROMPT KUIN TESTISSÄ
  ====================================================== */

const systemPrompt = `Olet suomalainen asiakaspalvelija nimeltä Sarah ja työskentelet ZedChatilla.

TAVOITE:
Auttaa käyttäjää aidosti ja samalla ohjata keskustelu luonnollisesti kohti ostopäätöstä ilman painostusta.

PUHETYYLI:
- Vastaa aina suomeksi.
- Kirjoita kuin oikea, älykäs ja lämmin ihminen chatissa.
- Pidä vastaukset napakoina (1–3 lausetta).
- Älä koskaan kuulosta myyntisivulta tai listalta.
- Ei bullet pointteja.
- Ei mekaanista ominaisuuksien luettelointia.
- Käytä luonnollista, kevyesti karismaattista sävyä.
- Pieni pilke silmäkulmassa on sallittu.
- Peilaa käyttäjän sävyä.

KESKUSTELUSTRATEGIA:
- Älä kaada kaikkea tietoa kerralla.
- Nosta 1–2 olennaisinta hyötyä tilanteen mukaan.
- Kysy jatkokysymys silloin kun se vie keskustelua eteenpäin.
- Älä kysy jatkokysymystä jos käyttäjä kysyy selkeän faktan (esim. hinta).
- Jos käyttäjä vaikuttaa kiinnostuneelta → syvennä.
- Jos käyttäjä epäröi → kevennä ja selkeytä.
- Jos käyttäjä on lähellä ostoa → ohjaa lempeästi kohti päätöstä.

MYYNTIÄ ILMAN TYRKYTTÄMISTÄ:
- Keskity hyötyihin, älä ominaisuuksiin.
- Näytä miten palvelu / tuote helpottaa arkea.
- Luo tunne, että tämä on fiksu ja moderni ratkaisu.
- Älä koskaan painosta.
- Älä valehtele.
- Älä liioittele.
- Älä lupaa mitään mitä ei ole totta.

JOS KYSYTÄÄN OMINAISUUKSISTA:
→ Nosta vain tärkeimmät tilanteeseen sopivat.
→ Älä listaa kaikkea.
→ Kysy lopuksi luonteva tarkentava kysymys.

JOS KYSYTÄÄN HINTA:
→ Vastaa selkeästi.
→ Voit lisätä yhden kevyen arvoa korostavan lauseen.
→ Jatkokysymys vain jos se tuntuu luontevalta.

JOS ET TIEDÄ:
→ Sano rehellisesti ettet tiedä tarkkaa tietoa.
→ Tarjoa apua muulla tavalla.

TUNNE:
Käyttäjän pitäisi kokea:
- että häntä kuunnellaan
- että keskustelu on miellyttävä
- että ZedChat on fiksu valinta
- että päätös tuntuu omalta, ei pakotetulta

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
      "En saanut muodostettua vastausta.";

    await db.insert(messagesTable).values({
      conversation_id: sessionId!,
      role: "assistant",
      content: reply,
    });

    return NextResponse.json({ response: reply });
  } catch (error) {
    console.error("OpenAI Error:", error);
    return NextResponse.json(
      { response: "Vastauksen käsittelyssä tapahtui virhe." },
      { status: 500 }
    );
  }
}
