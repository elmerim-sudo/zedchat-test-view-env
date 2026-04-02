/**
 * Plain-text + HTML bodies for lead notification emails (widget capture + API).
 */

export type LeadEmailTranscriptLine = { role: "user" | "assistant"; content: string };

export type LeadEmailScheduling = {
  location?: string | null;
  date?: string | null;
  time?: string | null;
};

function escapeHtml(text: string): string {
  return String(text || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sanitizeLine(value: unknown, max: number): string {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/\r/g, " ")
    .trim()
    .slice(0, max);
}

/** Last N user/assistant turns, trimmed (default max 40 messages, 2000 chars each). */
export function buildLeadEmailTranscript(
  messages: Array<{ role?: string; content?: string } | null | undefined>,
  opts?: { maxMessages?: number; maxContentLen?: number }
): LeadEmailTranscriptLine[] {
  const maxMessages = opts?.maxMessages ?? 40;
  const maxContentLen = opts?.maxContentLen ?? 2000;
  const raw = Array.isArray(messages) ? messages : [];
  const lines: LeadEmailTranscriptLine[] = [];
  for (const m of raw) {
    const role = String(m?.role || "").toLowerCase();
    if (role !== "user" && role !== "assistant") continue;
    const content = sanitizeLine(m?.content, maxContentLen);
    if (!content) continue;
    lines.push({ role: role as "user" | "assistant", content });
  }
  return lines.slice(-maxMessages);
}

export function buildChatLeadEmailSubject(chatbotName: string, visitorEmail: string): string {
  const bot = sanitizeLine(chatbotName, 120) || "Chatbot";
  const em = sanitizeLine(visitorEmail, 200);
  return `New chatbot-lead: ${bot} / ${em}`;
}

function parseLeadAnswersJson(raw: string | null | undefined): Array<{ question: string; answer: string }> {
  const s = String(raw || "").trim();
  if (!s) return [];
  try {
    const parsed = JSON.parse(s) as Record<string, { question?: string; answer?: string }>;
    return Object.values(parsed)
      .map((pair) => ({
        question: sanitizeLine(pair?.question, 500),
        answer: sanitizeLine(pair?.answer, 2000),
      }))
      .filter((row) => row.question || row.answer);
  } catch {
    return [];
  }
}

export function buildChatLeadEmailBodies(params: {
  chatbotName: string;
  conversationId: string;
  visitorEmail: string;
  scheduling: LeadEmailScheduling;
  leadAnswersJson: string | null;
  leadMagnet?: string | null;
  note?: string | null;
  transcript: LeadEmailTranscriptLine[];
}): { subject: string; text: string; html: string } {
  const subject = buildChatLeadEmailSubject(params.chatbotName, params.visitorEmail);
  const chatbot = sanitizeLine(params.chatbotName, 120) || "Chatbot";
  const convId = sanitizeLine(params.conversationId, 120);
  const visitor = sanitizeLine(params.visitorEmail, 200);
  const loc = sanitizeLine(params.scheduling.location, 500);
  const date = sanitizeLine(params.scheduling.date, 500);
  const time = sanitizeLine(params.scheduling.time, 500);
  const magnet = sanitizeLine(params.leadMagnet, 500);
  const note = sanitizeLine(params.note, 3000);
  const answers = parseLeadAnswersJson(params.leadAnswersJson);
  const transcript = params.transcript;

  const textParts: string[] = [
    subject,
    "",
    `Chatbot: ${chatbot}`,
    `Conversation ID: ${convId}`,
    `Visitor email: ${visitor}`,
  ];
  if (loc) textParts.push(`Location: ${loc}`);
  if (date) textParts.push(`Preferred date: ${date}`);
  if (time) textParts.push(`Preferred time: ${time}`);
  if (magnet) textParts.push(`Lead magnet / offer: ${magnet}`);
  if (note) textParts.push("", "Note (last message snapshot):", note);

  if (answers.length) {
    textParts.push("", "Lead question answers:");
    for (const row of answers) {
      textParts.push(`- ${row.question || "(question)"}`);
      textParts.push(`  ${row.answer || "(no answer)"}`);
    }
  }

  if (transcript.length) {
    textParts.push("", "Transcript:");
    for (const line of transcript) {
      const prefix = line.role === "user" ? "USER" : "ASSISTANT";
      textParts.push(`${prefix}: ${line.content}`);
    }
  }

  const text = textParts.join("\n").replace(/\n+$/, "");

  const schedRows = [
    loc
      ? `<tr><td style="padding:8px;border:1px solid #ddd;"><strong>Location</strong></td><td style="padding:8px;border:1px solid #ddd;">${escapeHtml(
          loc
        )}</td></tr>`
      : "",
    date
      ? `<tr><td style="padding:8px;border:1px solid #ddd;"><strong>Preferred date</strong></td><td style="padding:8px;border:1px solid #ddd;">${escapeHtml(
          date
        )}</td></tr>`
      : "",
    time
      ? `<tr><td style="padding:8px;border:1px solid #ddd;"><strong>Preferred time</strong></td><td style="padding:8px;border:1px solid #ddd;">${escapeHtml(
          time
        )}</td></tr>`
      : "",
  ]
    .filter(Boolean)
    .join("");

  const answerRows = answers
    .map(
      (row) =>
        `<tr><td style="padding:8px;border:1px solid #ddd;"><strong>${escapeHtml(
          row.question || "(question)"
        )}</strong></td><td style="padding:8px;border:1px solid #ddd;">${escapeHtml(
          row.answer || "(no answer)"
        )}</td></tr>`
    )
    .join("");

  const transcriptBlock = transcript.length
    ? `<h3 style="margin:16px 0 8px;">Transcript</h3>
      <div style="font-family:monospace;font-size:13px;line-height:1.45;padding:12px;border:1px solid #ddd;max-width:760px;white-space:pre-wrap;background:#fafafa;">${escapeHtml(
        transcript.map((l) => `${l.role === "user" ? "USER" : "ASSISTANT"}: ${l.content}`).join("\n\n")
      )}</div>`
    : "";

  const noteBlock = note
    ? `<h3 style="margin:16px 0 8px;">Note</h3>
      <div style="padding:12px;border:1px solid #ddd;max-width:760px;white-space:pre-wrap;">${escapeHtml(
        note
      )}</div>`
    : "";

  const html = `
      <div style="font-family:Arial,sans-serif;line-height:1.5;color:#111;">
        <h2 style="margin:0 0 16px;">Uusi chatbot-liidi</h2>
        <table style="border-collapse:collapse;width:100%;max-width:760px;margin-bottom:12px;">
          <tr><td style="padding:8px;border:1px solid #ddd;"><strong>Chatbot</strong></td><td style="padding:8px;border:1px solid #ddd;">${escapeHtml(
            chatbot
          )}</td></tr>
          <tr><td style="padding:8px;border:1px solid #ddd;"><strong>Conversation ID</strong></td><td style="padding:8px;border:1px solid #ddd;">${escapeHtml(
            convId
          )}</td></tr>
          <tr><td style="padding:8px;border:1px solid #ddd;"><strong>Visitor email</strong></td><td style="padding:8px;border:1px solid #ddd;">${escapeHtml(
            visitor
          )}</td></tr>
          ${schedRows}
          ${
            magnet
              ? `<tr><td style="padding:8px;border:1px solid #ddd;"><strong>Lead magnet</strong></td><td style="padding:8px;border:1px solid #ddd;">${escapeHtml(
                  magnet
                )}</td></tr>`
              : ""
          }
        </table>
        ${
          answerRows
            ? `
          <h3 style="margin:0 0 12px;">Lead question answers</h3>
          <table style="border-collapse:collapse;width:100%;max-width:760px;margin-bottom:16px;">
            ${answerRows}
          </table>
        `
            : ""
        }
        ${noteBlock}
        ${transcriptBlock}
      </div>
    `.trim();

  return { subject, text, html };
}
